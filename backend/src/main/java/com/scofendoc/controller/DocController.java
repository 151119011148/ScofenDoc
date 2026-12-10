package com.scofendoc.controller;

import com.scofendoc.dto.CollabTokenDto;
import com.scofendoc.dto.DocDto;
import com.scofendoc.dto.DocHitDto;
import com.scofendoc.dto.WorkspaceDto;
import com.scofendoc.entity.Workspace;
import com.scofendoc.security.AuthUser;
import com.scofendoc.security.CurrentUser;
import com.scofendoc.service.DocumentService;
import com.scofendoc.service.DocumentTrash;
import com.scofendoc.service.DocumentPreferences;
import com.scofendoc.service.DocumentCopies;
import com.scofendoc.service.DocumentMoves;
import com.scofendoc.service.DocumentTreeScope;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * 空间与文档元数据接口。
 *
 * 正文不在这里 —— 正文由前端经 WebSocket 走 Node 协同服务（Yjs）同步。
 * 这里只负责：空间列表、文档树（扁平）、新建（含父子）、重命名、移动、软删除，
 * 外加签发协同 token。所有接口都要求登录，权限校验在 Service 层（成员表驱动）。
 */
@RestController
@RequestMapping("/api")
public class DocController {

    private final DocumentService service;
    private final DocumentTrash trash;
    private final DocumentPreferences preferences;
    private final DocumentCopies copies;
    private final DocumentMoves moves;
    private final DocumentTreeScope treeScope;

    public DocController(DocumentService service, DocumentTrash trash, DocumentPreferences preferences, DocumentCopies copies,
                         DocumentMoves moves, DocumentTreeScope treeScope) {
        this.service = service;
        this.trash = trash;
        this.preferences = preferences;
        this.copies = copies;
        this.moves = moves;
        this.treeScope = treeScope;
    }

    /* ---------------- 空间 ---------------- */

    @GetMapping("/workspaces")
    public List<WorkspaceDto> workspaces() {
        return service.listWorkspaces(CurrentUser.id());
    }

    /** 新建空间：type=TEAM 才能邀请成员共享；kind 决定归入文档库还是知识库 */
    @PostMapping("/workspaces")
    public WorkspaceDto createWorkspace(@RequestBody Map<String, Object> body) {
        String name = body.get("name") == null ? null : String.valueOf(body.get("name"));
        Workspace.Type type = "TEAM".equalsIgnoreCase(String.valueOf(body.get("type")))
                ? Workspace.Type.TEAM : Workspace.Type.PERSONAL;
        Workspace.Kind kind = "KB".equalsIgnoreCase(String.valueOf(body.get("kind")))
                ? Workspace.Kind.KB : Workspace.Kind.DOC;
        return service.createWorkspace(name, type, kind, CurrentUser.get());
    }

    /**
     * 跨空间搜索标题 + 章节号 + 正文；q 为空即"最近更新"（主页用）。
     * 正文命中会在结果里带 snippet（上下文片段），供前端高亮展示。
     * limit 默认 20，服务端封顶 50。
     */
    @GetMapping("/docs/search")
    public List<DocHitDto> search(@RequestParam(required = false) String q,
                                  @RequestParam(defaultValue = "20") int limit,
                                  @RequestParam(required = false) Long workspaceId,
                                  @RequestParam(required = false) Integer days,
                                  @RequestParam(defaultValue = "all") String scope) {
        return service.searchDocs(q, limit, CurrentUser.id(), workspaceId, days, scope);
    }

    @GetMapping("/docs/{id}/favorite")
    public Map<String, Boolean> favorite(@PathVariable Long id) {
        service.requireDocView(id, CurrentUser.id());
        return Map.of("favorite", preferences.isFavorite(id, CurrentUser.id()));
    }

    @PutMapping("/docs/{id}/favorite")
    public Map<String, Boolean> setFavorite(@PathVariable Long id, @RequestBody Favorite request) {
        service.requireDocView(id, CurrentUser.id());
        preferences.favorite(id, CurrentUser.id(), request.favorite());
        return Map.of("favorite", request.favorite());
    }

    @PostMapping("/docs/{id}/visit")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void visit(@PathVariable Long id) {
        service.requireDocView(id, CurrentUser.id());
        preferences.visit(id, CurrentUser.id());
    }

    public record Favorite(boolean favorite) {}

    @GetMapping("/workspaces/{workspaceId}/templates")
    public List<DocumentCopies.Template> templates(@PathVariable Long workspaceId) {
        return copies.templates(workspaceId, CurrentUser.id());
    }

    @GetMapping("/docs/{id}/template")
    public Map<String, Boolean> template(@PathVariable Long id) {
        return Map.of("enabled", copies.isTemplate(id, CurrentUser.id()));
    }

    @PutMapping("/docs/{id}/template")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void template(@PathVariable Long id, @RequestBody Template request) {
        copies.mark(id, CurrentUser.id(), request.enabled());
    }

    @PostMapping("/docs/{id}/copy")
    public DocDto copy(@PathVariable Long id, @RequestBody CopyRequest request) {
        return copies.copy(id, request.workspaceId(), request.parentId(), request.title(),
                Boolean.TRUE.equals(request.includeChildren()), request.origin(), CurrentUser.id());
    }

    public record CopyRequest(Long workspaceId, Long parentId, String title, Boolean includeChildren, String origin) {}

    @GetMapping("/docs/{id}/transfer-info")
    public DocumentTreeScope.Info transferInfo(@PathVariable Long id) { return treeScope.info(id, CurrentUser.id()); }

    @PostMapping("/docs/{id}/move")
    public DocDto move(@PathVariable Long id, @RequestBody MoveRequest request) {
        return moves.move(id, request.workspaceId(), request.parentId(), CurrentUser.id());
    }

    public record MoveRequest(Long workspaceId, Long parentId) {}

    public record Template(boolean enabled) {}

    /* ---------------- 文档 ---------------- */

    /** 某空间下的全部文档（扁平 + parentId），前端自行组树 */
    @GetMapping("/workspaces/{workspaceId}/docs")
    public List<DocDto> list(@PathVariable Long workspaceId) {
        return service.listDocs(workspaceId, CurrentUser.id());
    }

    @GetMapping("/docs/{id}")
    public DocDto get(@PathVariable Long id) {
        return service.getDoc(id, CurrentUser.id());
    }

    /** 新建文档；带 parentId 即为子文档 */
    @PostMapping("/docs")
    public DocDto create(@RequestBody CreateDocRequest req) {
        return service.createDoc(req.workspaceId(), req.parentId(), req.title(), CurrentUser.id());
    }

    /** 重命名 / 移动（改父级 + 改同级顺序） */
    @PatchMapping("/docs/{id}")
    public DocDto update(@PathVariable Long id, @RequestBody UpdateDocRequest req) {
        Long userId = CurrentUser.id();
        if (Boolean.TRUE.equals(req.moveParent())) {
            return service.moveDoc(id, req.parentId(), req.index(), userId);
        }
        return service.renameDoc(id, req.title(), userId);
    }

    /** 软删除（含整棵子树） */
    @DeleteMapping("/docs/{id}")
    public Map<String, Object> delete(@PathVariable Long id) {
        int n = service.deleteDoc(id, CurrentUser.id());
        return Map.of("deleted", n);
    }

    /** 撤销删除：恢复被软删的文档及其子树（前端 Ctrl+Z 用这个） */
    @PostMapping("/docs/{id}/restore")
    public Map<String, Object> restore(@PathVariable Long id) {
        int n = service.restoreDoc(id, CurrentUser.id());
        return Map.of("restored", n);
    }

    @GetMapping("/workspaces/{workspaceId}/trash")
    public List<DocumentTrash.Entry> trash(@PathVariable Long workspaceId) {
        return trash.list(workspaceId, CurrentUser.id());
    }

    @DeleteMapping("/docs/{id}/purge")
    public Map<String, Integer> purge(@PathVariable Long id) {
        return Map.of("purged", trash.purge(id, CurrentUser.id()));
    }

    /** 协同 token：前端拿它连 WebSocket，只对本篇文档有效 */
    @GetMapping("/docs/{id}/collab-token")
    public CollabTokenDto collabToken(@PathVariable Long id) {
        AuthUser user = CurrentUser.get();
        return service.issueCollabToken(id, user);
    }

    public record CreateDocRequest(Long workspaceId, Long parentId, String title) {
    }

    /** index：拖拽落点在同级中的下标（null = 末尾） */
    public record UpdateDocRequest(String title, Long parentId, Boolean moveParent, Integer index) {
    }
}
