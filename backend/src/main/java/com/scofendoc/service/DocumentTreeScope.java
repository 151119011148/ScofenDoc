package com.scofendoc.service;

import com.scofendoc.entity.Doc;
import com.scofendoc.repository.DocRepository;
import com.scofendoc.repository.WorkspaceRepository;
import com.scofendoc.security.ForbiddenException;
import org.springframework.stereotype.Component;

import java.util.*;

/** Shared tree validation. Mutations hold both workspace locks before locking documents. */
@Component
public class DocumentTreeScope {
    private final DocRepository docs;
    private final WorkspaceRepository spaces;
    private final MembershipService membership;
    private final DocumentAccess access;

    public DocumentTreeScope(DocRepository docs, WorkspaceRepository spaces, MembershipService membership, DocumentAccess access) {
        this.docs = docs; this.spaces = spaces; this.membership = membership; this.access = access;
    }

    public Doc lock(Long id, Long destination, Long actor) {
        if (destination == null) throw new IllegalArgumentException("请选择目标空间");
        Long source = docs.workspaceIdOf(id).orElseThrow(this::denied);
        // A stable lock order also protects simultaneous A→B and B→A transfers.
        for (Long space : new TreeSet<>(List.of(source, destination))) spaces.lockById(space).orElseThrow(this::denied);
        Doc root = docs.lockById(id).filter(d -> !d.isDeleted()).orElseThrow(this::denied);
        if (!root.getWorkspaceId().equals(source)) throw new IllegalArgumentException("文档位置已变化，请刷新后重试");
        access.require(root, actor);
        return root;
    }

    public void destination(Long workspace, Long parent, Long actor) {
        membership.requireWrite(workspace, actor);
        if (parent == null) return;
        Doc target = docs.findByIdAndDeletedFalse(parent).orElseThrow(this::denied);
        if (!workspace.equals(target.getWorkspaceId())) throw new IllegalArgumentException("目标位置不属于所选空间");
        if (!access.require(target, actor).canWrite()) throw new ForbiddenException("目标位置不可编辑");
    }

    public List<Doc> subtree(Doc root, boolean children, Long actor) {
        return subtree(root, children, actor, 1000);
    }

    private List<Doc> subtree(Doc root, boolean children, Long actor, int limit) {
        if (!children) return List.of(root);
        // A grant on one document never reveals its otherwise private descendants.
        membership.requireView(root.getWorkspaceId(), actor);
        var all = docs.findByWorkspaceIdAndDeletedFalseOrderBySortOrderAscIdAsc(root.getWorkspaceId());
        var childrenOf = new HashMap<Long, List<Doc>>();
        for (Doc doc : all) if (doc.getParentId() != null) childrenOf.computeIfAbsent(doc.getParentId(), k -> new ArrayList<>()).add(doc);
        var result = new ArrayList<Doc>();
        var queue = new ArrayDeque<Doc>();
        var visited = new HashSet<Long>();
        queue.add(root);
        while (!queue.isEmpty()) {
            Doc doc = queue.removeFirst();
            if (!visited.add(doc.getId())) throw new IllegalArgumentException("文档目录存在循环，请先调整层级");
            access.require(doc, actor);
            result.add(doc);
            if (result.size() > limit) throw new IllegalArgumentException("一次最多处理 1000 篇文档，请分批操作");
            queue.addAll(childrenOf.getOrDefault(doc.getId(), List.of()));
        }
        return result;
    }

    public int nextOrder(Long workspace, Long parent) {
        return docs.findByWorkspaceIdAndDeletedFalseOrderBySortOrderAscIdAsc(workspace).stream()
                .filter(d -> Objects.equals(d.getParentId(), parent)).mapToInt(Doc::getSortOrder).max().orElse(0) + 1;
    }

    public record Info(int descendants, boolean canCopyChildren, boolean canMove, boolean canMoveAcrossSpaces) {}
    public Info info(Long id, Long actor) {
        Doc root = docs.findByIdAndDeletedFalse(id).orElseThrow(this::denied);
        var role = access.require(root, actor);
        var member = membership.roleOf(root.getWorkspaceId(), actor);
        if (member == null) return new Info(0, false, false, false);
        var tree = subtree(root, true, actor, Integer.MAX_VALUE);
        boolean move = member.canWrite() && role.canWrite();
        boolean cross = move && tree.stream().allMatch(d -> access.require(d, actor).canManage());
        return new Info(tree.size() - 1, true, move, cross);
    }

    private ForbiddenException denied() { return new ForbiddenException("文档或空间不存在或无权访问"); }
}
