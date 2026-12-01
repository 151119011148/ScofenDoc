package com.scofendoc.service;

import com.scofendoc.dto.CollabTokenDto;
import com.scofendoc.dto.DocDto;
import com.scofendoc.dto.DocHitDto;
import com.scofendoc.dto.WorkspaceDto;
import com.scofendoc.entity.Doc;
import com.scofendoc.entity.Workspace;
import com.scofendoc.entity.WorkspaceMember;
import com.scofendoc.repository.DocRepository;
import com.scofendoc.repository.AttachmentRepository;
import com.scofendoc.repository.WorkspaceMemberRepository;
import com.scofendoc.repository.WorkspaceRepository;
import com.scofendoc.security.AuthUser;
import com.scofendoc.security.ForbiddenException;
import com.scofendoc.security.JwtService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;

import java.time.LocalDateTime;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * 空间与文档元数据服务。
 *
 * 空间目录与树结构由空间成员角色管理，单篇内容授权统一走 DocumentAccess。
 *
 * 查不到记录时统一抛 403 而不是 404：不区分"不存在"和"不是你的"，
 * 避免被用来探测别人有哪些文档。
 */
@Service
public class DocumentService {

    private final WorkspaceRepository workspaceRepo;
    private final WorkspaceMemberRepository memberRepo;
    private final DocRepository docRepo;
    private final MembershipService membership;
    private final JwtService jwtService;
    private final CollabSearchClient collabSearch;
    private final DocumentAccess access;
    private final AttachmentRepository attachments;
    private final DocumentPreferences preferences;

    public DocumentService(WorkspaceRepository workspaceRepo,
                           WorkspaceMemberRepository memberRepo,
                           DocRepository docRepo,
                           MembershipService membership,
                           JwtService jwtService,
                           CollabSearchClient collabSearch, DocumentAccess access, AttachmentRepository attachments,
                           DocumentPreferences preferences) {
        this.workspaceRepo = workspaceRepo;
        this.memberRepo = memberRepo;
        this.docRepo = docRepo;
        this.membership = membership;
        this.jwtService = jwtService;
        this.collabSearch = collabSearch;
        this.access = access;
        this.attachments = attachments;
        this.preferences = preferences;
    }

    /* ---------------- 空间 ---------------- */

    /** 我能看到的所有空间：自己建的 + 被邀请加入的 */
    public List<WorkspaceDto> listWorkspaces(Long userId) {
        List<WorkspaceMember> mine = memberRepo.findByUserId(userId);
        if (mine.isEmpty()) {
            return List.of();
        }
        List<Long> ids = mine.stream().map(WorkspaceMember::getWorkspaceId).toList();
        var roleOf = new java.util.HashMap<Long, WorkspaceMember.Role>();
        mine.forEach(m -> roleOf.put(m.getWorkspaceId(), m.getRole()));

        return workspaceRepo.findAllById(ids).stream()
                .sorted(Comparator.comparingInt(Workspace::getSortOrder).thenComparing(Workspace::getId))
                .map(w -> toDto(w, roleOf.get(w.getId()), memberRepo.countByWorkspaceId(w.getId())))
                .toList();
    }

    /**
     * 新建空间。type=TEAM 即团队空间（可邀请成员共享）；
     * PERSONAL 是纯私人空间，成员接口会拒绝，保持"个人空间"的语义不被打穿。
     * kind 决定它出现在「文档库」还是「知识库」入口下，两者权限模型完全一致。
     */
    @Transactional
    public WorkspaceDto createWorkspace(String name, Workspace.Type type, Workspace.Kind kind, AuthUser owner) {
        Workspace w = new Workspace();
        w.setName(name == null || name.isBlank() ? "未命名空间" : name.trim());
        w.setType(type == null ? Workspace.Type.PERSONAL : type);
        w.setKind(kind == null ? Workspace.Kind.DOC : kind);
        w.setOwnerId(owner.id());
        w.setOwnerName(owner.displayName());
        w.setSortOrder((int) memberRepo.countByUserId(owner.id()));
        workspaceRepo.save(w);
        // 建空间的人自动是 OWNER，否则他自己都打不开
        membership.grantOwner(w.getId(), owner.id());
        return toDto(w, WorkspaceMember.Role.OWNER, 1);
    }

    /* ---------------- 文档 ---------------- */

    public List<DocDto> listDocs(Long workspaceId, Long userId) {
        membership.requireView(workspaceId, userId);
        List<Doc> all = docRepo.findByWorkspaceIdAndDeletedFalseOrderBySortOrderAscIdAsc(workspaceId);
        // 一次算完整棵树的章节号，前端拿到就能直接渲染，不必自己再拼一遍
        Map<Long, String> numbers = DocNumbers.of(all);
        var counts = attachments.countByWorkspace(workspaceId).stream()
                .collect(Collectors.toMap(AttachmentRepository.DocCount::getDocId, AttachmentRepository.DocCount::getTotal));
        return all.stream().map(d -> toDto(d, numbers.get(d.getId()), counts.getOrDefault(d.getId(), 0L))).toList();
    }

    public DocDto getDoc(Long id, Long userId) {
        return visibleDto(requireDoc(id, userId, false), userId);
    }

    private DocDto visibleDto(Doc doc, Long userId) {
        // A direct share must not expose position or parent ID in a private tree.
        if (membership.roleOf(doc.getWorkspaceId(), userId) == null) {
            return new DocDto(doc.getId(), doc.getWorkspaceId(), null, doc.getTitle(), null,
                    doc.getCollabKey(), 0, doc.getUpdatedAt(), attachments.countByDocIdAndRemovedFalse(doc.getId()));
        }
        return toDto(doc);
    }

    /**
     * 跨空间搜索：标题 / 派生章节号 / 正文。q 为空时退化成"最近更新"，主页复用。
     *
     * 搜索范围为当前空间成员权限及有效的单篇授权。
     * 正文检索委托给协同服务（它能解析 Yjs .bin）：这里只把当前用户可见、且未软删的
     * collabKey 传过去，协同服务只在这些 key 里搜，越权与软删风险在入口就被挡住。
     * 协同服务不可用时 client 返回空 Map，自动降级成原来的标题搜索，不会 500。
     *
     * 排序：标题命中 > 章节号命中 > 正文命中次数，最后按更新时间兜底。
     * 纯数字查询额外匹配派生章节号（搜 1.1 会命中该章及其子文档）。
     */
    public List<DocHitDto> searchDocs(String q, int limit, Long userId, Long workspaceId, Integer days, String scope) {
        List<Long> ids = memberRepo.findByUserId(userId).stream()
                .map(WorkspaceMember::getWorkspaceId)
                .toList();

        String kw = q == null ? "" : q.trim().toLowerCase();
        int cap = Math.max(1, Math.min(limit <= 0 ? 20 : limit, 50));

        var nameOf = new java.util.HashMap<Long, String>();
        workspaceRepo.findAllById(ids).forEach(w -> nameOf.put(w.getId(), w.getName()));

        // 搜索本来就查了全部可见文档：直接用这批数据算编号，不用为每个结果再查一次树
        List<Doc> memberDocs = ids.isEmpty() ? List.of() : docRepo.findByWorkspaceIdInAndDeletedFalseOrderByUpdatedAtDesc(ids);
        Map<Long, String> numbers = DocNumbers.of(memberDocs);
        var prefs = preferences.ofUser(userId);
        var candidates = new java.util.LinkedHashMap<Long, Doc>();
        memberDocs.forEach(doc -> candidates.put(doc.getId(), doc));
        docRepo.findAllById(access.sharedIds(userId)).stream().filter(d -> !d.isDeleted())
                .forEach(doc -> candidates.putIfAbsent(doc.getId(), doc));
        var minDate = days == null ? null : LocalDateTime.now().minusDays(Math.min(3650, Math.max(1, days)));
        List<Doc> all = candidates.values().stream().filter(d -> {
            if (workspaceId != null && (!ids.contains(workspaceId) || !workspaceId.equals(d.getWorkspaceId()))) return false;
            if (minDate != null && d.getUpdatedAt().isBefore(minDate)) return false;
            var pref = prefs.get(d.getId());
            if ("favorites".equals(scope)) return pref != null && pref.favorite();
            if ("recent".equals(scope)) return pref != null && pref.visitedAt() != null;
            return true;
        }).toList();
        boolean chapterQuery = kw.matches("\\d+(\\.\\d+)*");

        // 正文命中：只在有关键词时查；「最近更新」(q='') 不应触发全文扫描
        Map<String, CollabSearchClient.Hit> bodyHits = Map.of();
        if (!kw.isEmpty()) {
            List<String> keys = all.stream()
                    .map(Doc::getCollabKey)
                    .filter(Objects::nonNull)
                    .toList();
            bodyHits = collabSearch.search(kw, keys, Math.max(cap * 4, 100));
        }
        final Map<String, CollabSearchClient.Hit> hits = bodyHits;

        record Scored(Doc doc, String snippet, int score) {
        }
        List<Scored> scored = new ArrayList<>();
        for (Doc d : all) {
            if (kw.isEmpty()) {
                scored.add(new Scored(d, null, 0));
                continue;
            }
            String title = d.getTitle() == null ? "" : d.getTitle().toLowerCase();
            boolean titleHit = title.contains(kw);
            String n = numbers.get(d.getId());
            boolean chapterHit = chapterQuery && n != null && (n.equals(kw) || n.startsWith(kw + "."));
            CollabSearchClient.Hit body = hits.get(d.getCollabKey());
            if (!titleHit && !chapterHit && body == null) continue;

            int score = titleHit ? 1000 : (chapterHit ? 600 : 0);
            if (body != null) score += Math.min(body.hits(), 50) * 10;
            scored.add(new Scored(d, body == null ? null : body.snippet(), score));
        }

        scored.sort(Comparator.comparingInt(Scored::score).reversed()
                .thenComparing(Comparator.comparing((Scored s) -> "recent".equals(scope)
                        ? prefs.get(s.doc().getId()).visitedAt() : s.doc().getUpdatedAt()).reversed()));

        return scored.stream()
                .filter(s -> docRepo.findByIdAndDeletedFalse(s.doc().getId())
                        .filter(doc -> Objects.equals(doc.getCollabKey(), s.doc().getCollabKey()))
                        .filter(doc -> access.role(doc, userId) != null).isPresent())
                .limit(cap)
                .map(s -> {
                    Doc doc = s.doc();
                    boolean member = nameOf.containsKey(doc.getWorkspaceId()) &&
                            membership.roleOf(doc.getWorkspaceId(), userId) != null;
                    var pref = prefs.get(doc.getId());
                    return new DocHitDto(doc.getId(), doc.getTitle(), member ? numbers.get(doc.getId()) : null,
                            member ? doc.getWorkspaceId() : null,
                            member ? nameOf.get(doc.getWorkspaceId()) : "分享给我",
                            member ? doc.getParentId() : null, doc.getUpdatedAt(), s.snippet(),
                            pref != null && pref.favorite(), pref == null ? null : pref.visitedAt());
                })
                .toList();
    }

    /**
     * 新建文档。parentId 非空即为「子文档」，从而支持任意层级。
     * collabKey 用 UUID，作为 Yjs 房间名与落盘文件名。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public DocDto createDoc(Long workspaceId, Long parentId, String title, Long userId) {
        lockTree(workspaceId);
        membership.requireWrite(workspaceId, userId);
        if (parentId != null) {
            Doc parent = requireDoc(parentId, userId, false);
            if (!parent.getWorkspaceId().equals(workspaceId)) {
                throw new IllegalArgumentException("父文档不属于该空间");
            }
        }
        Doc d = new Doc();
        d.setWorkspaceId(workspaceId);
        d.setParentId(parentId);
        d.setTitle(title == null || title.isBlank() ? "无标题文档" : title.trim());
        d.setCollabKey(UUID.randomUUID().toString());
        d.setSortOrder(nextSortOrder(workspaceId, parentId));
        docRepo.save(d);
        return toDto(d);
    }

    @Transactional
    public DocDto renameDoc(Long id, String title, Long userId) {
        Doc d = docRepo.lockById(id).filter(doc -> !doc.isDeleted())
                .orElseThrow(() -> new ForbiddenException("文档不存在或无权访问"));
        if (!access.require(d, userId).canWrite()) throw new ForbiddenException("文档仅可查看");
        if (title != null && !title.isBlank()) {
            d.setTitle(title.trim());
        }
        d.setUpdatedAt(LocalDateTime.now());
        docRepo.save(d);
        return visibleDto(d, userId);
    }

    /**
     * 移动文档（拖拽改层级 / 改顺序）。
     *
     * parentId 为新的父节点（null = 根）；index 为目标位置（在同级中的下标，null = 末尾）。
     * 落库时把目标父节点下的兄弟整体重新编号 1..n，这样前端拖拽只关心"插到第几个"，
     * 不需要自己算中间值，插入 N 次后 sortOrder 也不会膨胀。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public DocDto moveDoc(Long id, Long parentId, Integer index, Long userId) {
        lockTree(workspaceOf(id));
        Doc d = requireDoc(id, userId, true);
        membership.requireWrite(d.getWorkspaceId(), userId);
        if (parentId != null) {
            if (parentId.equals(id)) {
                throw new IllegalArgumentException("不能把文档挂到自己下面");
            }
            Doc parent = requireDoc(parentId, userId, true);
            if (!parent.getWorkspaceId().equals(d.getWorkspaceId())) {
                throw new IllegalArgumentException("不能跨空间移动");
            }
            if (isDescendant(parentId, id)) {
                throw new IllegalArgumentException("不能移动到自己的子文档下（会形成环）");
            }
        }

        Long workspaceId = d.getWorkspaceId();
        d.setParentId(parentId);

        // 目标父节点下的其它兄弟（排除自己，避免重复插入）
        List<Doc> siblings = new ArrayList<>(docRepo
                .findByWorkspaceIdAndDeletedFalseOrderBySortOrderAscIdAsc(workspaceId).stream()
                .filter(x -> Objects.equals(x.getParentId(), parentId) && !x.getId().equals(id))
                .toList());

        int pos = index == null ? siblings.size() : Math.max(0, Math.min(index, siblings.size()));
        siblings.add(pos, d);
        for (int i = 0; i < siblings.size(); i++) {
            siblings.get(i).setSortOrder(i + 1);
        }
        docRepo.saveAll(siblings);
        return toDto(d);
    }

    /** 软删除整棵子树：元数据标记 deleted，协同二进制文件保留，便于恢复 */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public int deleteDoc(Long id, Long userId) {
        lockTree(workspaceOf(id));
        Doc root = docRepo.lockById(id).filter(d -> !d.isDeleted())
                .orElseThrow(() -> new ForbiddenException("文档不存在或无权访问"));
        membership.requireWrite(root.getWorkspaceId(), userId);
        List<Doc> all = docRepo.findByWorkspaceIdAndDeletedFalse(root.getWorkspaceId());
        var toDelete = new HashSet<Long>();
        Deque<Long> queue = new ArrayDeque<>();
        queue.add(id);
        while (!queue.isEmpty()) {
            Long cur = queue.poll();
            if (!toDelete.add(cur)) continue;
            all.stream().filter(x -> cur.equals(x.getParentId())).forEach(x -> queue.add(x.getId()));
        }
        LocalDateTime now = LocalDateTime.now();
        String batch = UUID.randomUUID().toString();
        all.stream()
                .filter(x -> toDelete.contains(x.getId()))
                .forEach(x -> { x.setDeleted(true); x.setDeleteBatch(batch); x.setUpdatedAt(now); });
        docRepo.saveAll(all);
        return toDelete.size();
    }

    /**
     * 撤销删除：把这篇文档以及它整棵子树里被标记删除的节点恢复回来。
     *
     * 删除本来就是软删（deleted 标记 + 协同 bin 保留），所以恢复不需要重建正文。
     * 唯一要处理的是「父级也被删了」的情况：那时挂回根节点，避免出现孤儿文档
     * ——挂着的父 id 找不到，前端会把它当成根节点渲染，位置会莫名其妙。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public int restoreDoc(Long id, Long userId) {
        lockTree(workspaceOf(id));
        Doc root = docRepo.lockById(id).filter(d -> !d.isPurged())
                .orElseThrow(() -> new ForbiddenException("文档不存在或无法恢复"));
        membership.requireWrite(root.getWorkspaceId(), userId);
        if (!root.isDeleted()) return 0;

        List<Doc> all = docRepo.findByWorkspaceId(root.getWorkspaceId());
        var subtree = new HashSet<Long>();
        Deque<Long> queue = new ArrayDeque<>();
        queue.add(id);
        while (!queue.isEmpty()) {
            Long cur = queue.poll();
            if (!subtree.add(cur)) continue;
            all.stream().filter(x -> cur.equals(x.getParentId())).forEach(x -> queue.add(x.getId()));
        }

        List<Doc> hit = all.stream()
                .filter(x -> subtree.contains(x.getId()) && x.isDeleted() && !x.isPurged()
                        && (x.getId().equals(id) || root.getDeleteBatch() != null
                            && Objects.equals(x.getDeleteBatch(), root.getDeleteBatch())))
                .toList();

        if (root.getParentId() != null) {
            Doc parent = docRepo.findById(root.getParentId()).orElse(null);
            if (parent == null || parent.isDeleted()) {
                root.setParentId(null);
                root.setSortOrder(nextSortOrder(root.getWorkspaceId(), null));
            }
        }
        LocalDateTime now = LocalDateTime.now();
        for (Doc d : hit) {
            d.setDeleted(false);
            d.setDeleteBatch(null);
            d.setUpdatedAt(now);
        }
        docRepo.saveAll(hit);
        return hit.size();
    }

    /**
     * 签发协同 token：只能用于这一个文档房间，且默认 2 小时过期。
     * 查看者也能连接，由协同服务按后端实时权限设置只读模式。
     */
    public CollabTokenDto issueCollabToken(Long docId, AuthUser user) {
        Doc d = requireDoc(docId, user.id(), false);
        boolean canWrite = access.require(d, user.id()).canWrite();
        return new CollabTokenDto(jwtService.issueCollabToken(user, d.getCollabKey(), canWrite, user.tokenVersion()),
                jwtService.collabTtlSeconds(), canWrite);
    }

    /* ---------------- 内部 ---------------- */

    private Long workspaceOf(Long docId) {
        return docRepo.workspaceIdOf(docId).orElseThrow(() -> new ForbiddenException("文档不存在或无权访问"));
    }

    private void lockTree(Long workspaceId) {
        if (workspaceId == null) throw new IllegalArgumentException("需要指定空间");
        workspaceRepo.lockById(workspaceId).orElseThrow(() -> new ForbiddenException("空间不存在或无权访问"));
    }

    /**
     * 供附件等外部模块校验「用户能否访问这篇文档」（只读语义）。
     * 复用同一套空间角色判定，避免附件下载绕过文档的成员权限。
     */
    public Doc requireDocView(Long docId, Long userId) {
        return requireDoc(docId, userId, false);
    }

    public DocumentAccess.Role requireDocRole(Long docId, Long userId) {
        return access.require(liveDoc(docId), userId);
    }

    /** 供附件上传校验「用户能否写这篇文档」 */
    public Doc requireDocWrite(Long docId, Long userId) {
        return requireDoc(docId, userId, true);
    }

    /** 附件上传结束后再加锁确认，避免删除与上传完成交叉。 */
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.MANDATORY)
    public void lockDocWrite(Long docId, Long userId) {
        Doc doc = docRepo.lockById(docId).filter(d -> !d.isDeleted())
                .orElseThrow(() -> new ForbiddenException("文档不存在或无权访问"));
        if (!access.require(doc, userId).canWrite()) throw new ForbiddenException("文档仅可查看");
    }

    /** 校验单篇文档的有效权限 */
    private Doc requireDoc(Long docId, Long userId, boolean write) {
        Doc d = liveDoc(docId);
        var role = access.require(d, userId);
        if (write && !role.canWrite()) throw new ForbiddenException("文档仅可查看");
        return d;
    }

    private Doc liveDoc(Long docId) {
        return docRepo.findByIdAndDeletedFalse(docId)
                .orElseThrow(() -> new ForbiddenException("文档不存在或无权访问：" + docId));
    }

    /** 同级排序号，从 1 开始 */
    private int nextSortOrder(Long workspaceId, Long parentId) {
        return docRepo.findByWorkspaceIdAndDeletedFalseOrderBySortOrderAscIdAsc(workspaceId).stream()
                .filter(x -> Objects.equals(x.getParentId(), parentId))
                .mapToInt(Doc::getSortOrder).max().orElse(0) + 1;
    }

    /** candidate 是否在 ancestorId 的子树内（用于防止移动成环） */
    private boolean isDescendant(Long candidateId, Long ancestorId) {
        Long cur = candidateId;
        var visited = new HashSet<Long>();
        while (cur != null) {
            if (cur.equals(ancestorId) || !visited.add(cur)) return true;
            Doc d = docRepo.findById(cur).orElse(null);
            cur = d == null ? null : d.getParentId();
        }
        return false;
    }

    /**
     * 单篇返回（get / 新建 / 改名 / 移动）也要带上章节号。
     * 移动会同时改掉兄弟节点的 sortOrder，所以必须按「当前库里的最新结构」重算，
     * 不能用移动前的旧位置——否则刚拖完返回的那一篇编号是错的。
     */
    private DocDto toDto(Doc d) {
        List<Doc> all = docRepo.findByWorkspaceIdAndDeletedFalseOrderBySortOrderAscIdAsc(d.getWorkspaceId());
        return toDto(d, DocNumbers.of(all).get(d.getId()), attachments.countByDocIdAndRemovedFalse(d.getId()));
    }

    private DocDto toDto(Doc d, String number, long attachmentCount) {
        return new DocDto(d.getId(), d.getWorkspaceId(), d.getParentId(),
                d.getTitle(), number, d.getCollabKey(), d.getSortOrder(), d.getUpdatedAt(), attachmentCount);
    }

    private WorkspaceDto toDto(Workspace w, WorkspaceMember.Role role, long memberCount) {
        return new WorkspaceDto(w.getId(), w.getName(), w.getType().name(), w.getKind().name(),
                w.getOwnerName(), role == null ? null : role.name(), memberCount);
    }
}
