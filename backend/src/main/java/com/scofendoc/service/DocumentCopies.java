package com.scofendoc.service;

import com.scofendoc.dto.DocDto;
import com.scofendoc.entity.Attachment;
import com.scofendoc.entity.Doc;
import com.scofendoc.repository.AttachmentRepository;
import com.scofendoc.repository.DocRepository;
import com.scofendoc.security.ForbiddenException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class DocumentCopies {
    public record Template(Long id, String title) {}
    private final DocumentTreeScope scope;
    private final DocumentService documents;
    private final DocRepository docs;
    private final DocumentAccess access;
    private final MembershipService members;
    private final AttachmentRepository attachments;
    private final JdbcTemplate jdbc;
    private final CollabOperations collab;
    private final Path storage;

    public DocumentCopies(DocumentTreeScope scope, DocumentService documents, DocRepository docs, DocumentAccess access,
                          MembershipService members, AttachmentRepository attachments, JdbcTemplate jdbc,
                          CollabOperations collab, @Value("${scofendoc.attachments.dir}") String directory) {
        this.scope = scope;
        this.documents = documents;
        this.docs = docs;
        this.access = access;
        this.members = members;
        this.attachments = attachments;
        this.jdbc = jdbc;
        this.collab = collab;
        this.storage = Path.of(directory).toAbsolutePath().normalize();
    }

    public List<Template> templates(Long space, Long actor) {
        members.requireView(space, actor);
        return jdbc.query("""
                SELECT d.id,d.title FROM doc_template t JOIN doc d ON d.id=t.doc_id
                WHERE d.workspace_id=? AND d.deleted=b'0' ORDER BY t.created_at DESC,d.id
                """, (r, n) -> new Template(r.getLong(1), r.getString(2)), space);
    }

    public boolean isTemplate(Long id, Long actor) {
        documents.requireDocView(id, actor);
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM doc_template WHERE doc_id=?)",
                Boolean.class, id));
    }

    @Transactional
    public void mark(Long id, Long actor, boolean enabled) {
        var doc = docs.lockById(id).filter(d -> !d.isDeleted())
                .orElseThrow(() -> new ForbiddenException("文档不存在或无权访问"));
        if (!access.require(doc, actor).canManage()) throw new ForbiddenException("需要文档管理权限");
        if (enabled) jdbc.update("INSERT IGNORE INTO doc_template(doc_id) VALUES (?)", id);
        else jdbc.update("DELETE FROM doc_template WHERE doc_id=?", id);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public DocDto copy(Long id, Long workspace, Long parent, String title, boolean includeChildren, String origin, Long actor) {
        var source = scope.lock(id, workspace, actor);
        scope.destination(workspace, parent, actor);
        var sources = scope.subtree(source, includeChildren, actor);
        // Lock media and metadata in a deterministic order after taking workspace locks.
        sources.stream().sorted(java.util.Comparator.comparing(Doc::getId)).forEach(doc -> docs.lockById(doc.getId()).orElseThrow());
        var createdFiles = new ArrayList<Path>();
        var targets = new java.util.LinkedHashMap<Long, Doc>();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCompletion(int status) {
                if (status != STATUS_ROLLED_BACK) return;
                if (!targets.isEmpty()) {
                    try { collab.call("discard-copies", Map.of("rooms", targets.values().stream().map(Doc::getCollabKey).toList())); }
                    catch (RuntimeException error) { org.slf4j.LoggerFactory.getLogger(DocumentCopies.class).warn("Could not discard document copies", error); }
                }
                for (Path file : createdFiles) {
                    try { Files.deleteIfExists(file); }
                    catch (IOException error) { org.slf4j.LoggerFactory.getLogger(DocumentCopies.class).warn("Could not discard copied attachment", error); }
                }
            }
        });
        String name = title == null || title.isBlank() ? source.getTitle().strip() + " 的副本" : title.strip();
        if (name.length() > 200) name = name.substring(0, 200);
        int order = scope.nextOrder(workspace, parent);
        for (Doc original : sources) {
            Doc target = new Doc();
            target.setWorkspaceId(workspace);
            target.setParentId(original.getId().equals(id) ? parent : targets.get(original.getParentId()).getId());
            target.setTitle(original.getId().equals(id) ? name : original.getTitle());
            target.setSortOrder(original.getId().equals(id) ? order : original.getSortOrder());
            target.setCollabKey(UUID.randomUUID().toString());
            docs.save(target);
            targets.put(original.getId(), target);
        }
        docs.flush();
        var documentMap = new HashMap<String, Map<String, Long>>();
        targets.forEach((original, target) -> documentMap.put(original.toString(), Map.of("id", target.getId(), "workspace", workspace)));
        for (Doc original : sources) {
            Doc target = targets.get(original.getId());
            copyContent(original, target, actor, createdFiles, documentMap, origin == null ? "" : origin);
        }
        return documents.getDoc(targets.get(id).getId(), actor);
    }

    private void copyContent(Doc source, Doc target, Long actor, List<Path> createdFiles,
                             Map<String, Map<String, Long>> documentMap, String origin) {
        Long id = source.getId();
        // Prepare one immutable content snapshot, so edits during attachment copying cannot
        // introduce an image or reference absent from the asset manifest being copied.
        var assets = collab.call("prepare-copy", Map.of("room", source.getCollabKey(), "newRoom", target.getCollabKey()));
        var images = new HashMap<String, String>();
        String sourcePrefix = "/api/docs/" + id + "/images/";
        for (var node : assets.path("images")) {
            String src = node.asText();
            if (src.startsWith(sourcePrefix)) {
                String assetId = src.substring(sourcePrefix.length());
                if (!assetId.matches("[0-9a-f]{32}")) throw new IllegalArgumentException("文档包含无效图片，请先检查原文档");
                int linked = jdbc.update("""
                        INSERT IGNORE INTO doc_image(doc_id,asset_id,extension)
                        SELECT ?,asset_id,extension FROM doc_image WHERE doc_id=? AND asset_id=?
                        """, target.getId(), id, assetId);
                if (linked > 0) images.put(src, "/api/docs/" + target.getId() + "/images/" + assetId);
            } else if (src.contains("/files/")) {
                int linked = jdbc.update("""
                        INSERT IGNORE INTO doc_legacy_image(doc_id,source_hash)
                        SELECT ?,source_hash FROM doc_legacy_image WHERE doc_id=? AND source_hash=?
                        """, target.getId(), id, CollabOperations.digest(src));
                if (linked > 0) images.put(src, src);
            }
            if ((src.startsWith("/api/docs/") || src.contains("/files/")) && !images.containsKey(src))
                throw new IllegalArgumentException("无法复制原文档中的图片，请先检查图片是否可访问");
        }
        var attachmentMap = new HashMap<String, Long>();
        for (var file : attachments.findByDocIdAndRemovedFalseOrderByIdDesc(id)) {
            attachmentMap.put(file.getId().toString(), copyAttachment(file, target.getId(), actor, createdFiles));
        }
        for (var referenced : assets.path("attachments")) if (!attachmentMap.containsKey(referenced.asText()))
            throw new IllegalArgumentException("原文档引用的附件已移除，请先检查附件");
        collab.call("copy-content", Map.of("room", source.getCollabKey(), "newRoom", target.getCollabKey(), "prepared", true,
                "assetMap", Map.of("images", images, "attachments", attachmentMap, "documents", documentMap, "origin", origin)));
    }

    private Long copyAttachment(Attachment source, Long doc, Long actor, List<Path> createdFiles) {
        if (!source.getStoredName().matches("[0-9]{6}/[0-9a-f]{32}")) throw new IllegalStateException("附件路径无效");
        String stored = LocalDate.now().format(DateTimeFormatter.ofPattern("yyyyMM")) +
                "/" + UUID.randomUUID().toString().replace("-", "");
        Path target = storage.resolve(stored);
        try {
            Files.createDirectories(target.getParent());
            createdFiles.add(target);
            Files.copy(storage.resolve(source.getStoredName()), target);
        } catch (IOException e) {
            throw new IllegalStateException("无法复制文档附件", e);
        }
        Attachment file = new Attachment();
        file.setDocId(doc);
        file.setStoredName(stored);
        file.setOriginalName(source.getOriginalName());
        file.setContentType(source.getContentType());
        file.setSizeBytes(source.getSizeBytes());
        file.setUploadedBy(actor);
        return attachments.save(file).getId();
    }
}
