package com.scofendoc.service;

import com.scofendoc.dto.DocDto;
import com.scofendoc.entity.Attachment;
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
    private final DocumentService documents;
    private final DocRepository docs;
    private final DocumentAccess access;
    private final MembershipService members;
    private final AttachmentRepository attachments;
    private final JdbcTemplate jdbc;
    private final CollabOperations collab;
    private final Path storage;

    public DocumentCopies(DocumentService documents, DocRepository docs, DocumentAccess access,
                          MembershipService members, AttachmentRepository attachments, JdbcTemplate jdbc,
                          CollabOperations collab, @Value("${scofendoc.attachments.dir}") String directory) {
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
    public DocDto copy(Long id, Long workspace, Long parent, String title, Long actor) {
        var source = documents.requireDocView(id, actor);
        String name = title == null || title.isBlank() ? source.getTitle().strip() + " 的副本" : title.strip();
        if (name.length() > 200) name = name.substring(0, 200);
        var target = documents.createDoc(workspace, parent, name, actor);
        source = docs.lockById(id).filter(d -> !d.isDeleted())
                .orElseThrow(() -> new ForbiddenException("文档不存在或无权访问"));
        access.require(source, actor);
        var createdFiles = new ArrayList<Path>();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCompletion(int status) {
                if (status != STATUS_ROLLED_BACK) return;
                try {
                    collab.call("discard-copy", Map.of("newRoom", target.collabKey()));
                } catch (RuntimeException e) {
                    org.slf4j.LoggerFactory.getLogger(DocumentCopies.class).warn("Could not discard document copy {}", target.id(), e);
                }
                for (Path file : createdFiles) {
                    try { Files.deleteIfExists(file); } catch (IOException e) {
                        org.slf4j.LoggerFactory.getLogger(DocumentCopies.class).warn("Could not discard copied attachment", e);
                    }
                }
            }
        });

        var assets = collab.call("content-assets", Map.of("docId", id.toString(), "room", source.getCollabKey()));
        var images = new HashMap<String, String>();
        String sourcePrefix = "/api/docs/" + id + "/images/";
        for (var node : assets.path("images")) {
            String src = node.asText();
            if (src.startsWith(sourcePrefix)) {
                String assetId = src.substring(sourcePrefix.length());
                if (!assetId.matches("[0-9a-f]{32}")) continue;
                int linked = jdbc.update("""
                        INSERT IGNORE INTO doc_image(doc_id,asset_id,extension)
                        SELECT ?,asset_id,extension FROM doc_image WHERE doc_id=? AND asset_id=?
                        """, target.id(), id, assetId);
                if (linked > 0) images.put(src, "/api/docs/" + target.id() + "/images/" + assetId);
            } else if (src.contains("/files/")) {
                String hash = CollabOperations.digest(src);
                int linked = jdbc.update("""
                        INSERT IGNORE INTO doc_legacy_image(doc_id,source_hash)
                        SELECT ?,source_hash FROM doc_legacy_image WHERE doc_id=? AND source_hash=?
                        """, target.id(), id, hash);
                if (linked > 0) images.put(src, src);
            }
        }
        var attachmentMap = new HashMap<String, Long>();
        for (var file : attachments.findByDocIdAndRemovedFalseOrderByIdDesc(id)) {
            attachmentMap.put(file.getId().toString(), copyAttachment(file, target.id(), actor, createdFiles));
        }
        collab.call("copy-content", Map.of("room", source.getCollabKey(), "newRoom", target.collabKey(),
                "assetMap", Map.of("images", images, "attachments", attachmentMap)));
        return documents.getDoc(target.id(), actor);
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
