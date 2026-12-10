package com.scofendoc.service;

import com.scofendoc.dto.DocDto;
import com.scofendoc.repository.DocRepository;
import com.scofendoc.security.ForbiddenException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.LocalDateTime;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

@Service
public class DocumentMoves {
    private final DocumentTreeScope scope;
    private final DocRepository docs;
    private final MembershipService membership;
    private final DocumentAccess access;
    private final DocumentService documents;
    private final CollabOperations collab;

    public DocumentMoves(DocumentTreeScope scope, DocRepository docs, MembershipService membership,
                         DocumentAccess access, DocumentService documents, CollabOperations collab) {
        this.scope = scope; this.docs = docs; this.membership = membership;
        this.access = access; this.documents = documents; this.collab = collab;
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public DocDto move(Long id, Long workspace, Long parent, Long actor) {
        var root = scope.lock(id, workspace, actor);
        Long source = root.getWorkspaceId();
        membership.requireWrite(source, actor);
        if (!access.require(root, actor).canWrite()) throw new ForbiddenException("文档仅可查看");
        scope.destination(workspace, parent, actor);
        var tree = scope.subtree(root, true, actor);
        var ids = tree.stream().map(d -> d.getId()).collect(Collectors.toSet());
        if (parent != null && ids.contains(parent)) throw new IllegalArgumentException("不能移动到自己或自己的子文档下面");
        boolean cross = !source.equals(workspace);
        if (!cross && Objects.equals(root.getParentId(), parent)) return documents.getDoc(id, actor);
        // Serialize media uploads, sharing changes and snapshots with the metadata transfer.
        tree.stream().sorted(java.util.Comparator.comparing(d -> d.getId())).forEach(d -> docs.lockById(d.getId()).orElseThrow());
        if (cross && tree.stream().anyMatch(d -> !access.require(d, actor).canManage()))
            throw new ForbiddenException("跨空间移动需要当前文档及全部子文档的管理权限");
        int order = scope.nextOrder(workspace, parent);
        if (cross) {
            // Trash remains in the source space; restoring it must never attach across spaces.
            for (var deleted : docs.findByWorkspaceId(source)) {
                if (deleted.isDeleted() && ids.contains(deleted.getParentId())) { deleted.setParentId(null); docs.save(deleted); }
            }
            for (var doc : tree) { doc.setWorkspaceId(workspace); doc.setUpdatedAt(LocalDateTime.now()); }
        }
        root.setParentId(parent); root.setSortOrder(order);
        docs.saveAll(tree);
        docs.flush();
        if (cross) TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() {
                try { collab.call("invalidate-access", Map.of("docIds", ids.stream().map(String::valueOf).toList())); }
                catch (RuntimeException error) {
                    // The ordinary short access leases still enforce the new membership.
                    org.slf4j.LoggerFactory.getLogger(DocumentMoves.class).warn("Could not immediately renew moved document sessions", error);
                }
            }
        });
        // IDs, rooms, attachments and versions stay intact; only inherited membership changes.
        return documents.getDoc(id, actor);
    }
}
