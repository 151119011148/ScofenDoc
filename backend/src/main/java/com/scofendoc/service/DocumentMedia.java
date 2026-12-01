package com.scofendoc.service;

import com.scofendoc.entity.Doc;
import com.scofendoc.security.ForbiddenException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.UUID;

@Service
public class DocumentMedia {
    private final JdbcTemplate jdbc;
    private final DocumentService documents;
    private final CollabOperations collab;
    private final Path images;
    private final Path legacy;

    public DocumentMedia(JdbcTemplate jdbc, DocumentService documents, CollabOperations collab,
                         @Value("${scofendoc.attachments.dir}") String attachmentsDir,
                         @Value("${scofendoc.files.dir}") String legacyDir) {
        this.jdbc = jdbc;
        this.documents = documents;
        this.collab = collab;
        this.images = Path.of(attachmentsDir).toAbsolutePath().normalize().resolve("_images");
        this.legacy = Path.of(legacyDir).toAbsolutePath().normalize();
    }

    @Transactional
    public Map<String, String> save(Long docId, Long userId, byte[] bytes, String extension) {
        documents.lockDocWrite(docId, userId);
        String id = UUID.randomUUID().toString().replace("-", "");
        Path file = images.resolve(id + extension);
        try {
            Files.createDirectories(images);
            Files.write(file, bytes, java.nio.file.StandardOpenOption.CREATE_NEW);
            jdbc.update("INSERT INTO doc_image (doc_id,asset_id,extension) VALUES (?,?,?)", docId, id, extension);
        } catch (IOException e) {
            throw new IllegalStateException("图片保存失败", e);
        } catch (RuntimeException e) {
            try { Files.deleteIfExists(file); } catch (IOException cleanup) { e.addSuppressed(cleanup); }
            throw e;
        }
        return Map.of("url", "/api/docs/" + docId + "/images/" + id);
    }

    public ResponseEntity<Resource> read(Long docId, Long userId, String id) {
        documents.requireDocView(docId, userId);
        if (!id.matches("[0-9a-f]{32}")) throw denied();
        var matches = jdbc.queryForList("SELECT extension FROM doc_image WHERE doc_id=? AND asset_id=?",
                String.class, docId, id);
        if (matches.isEmpty()) throw denied();
        String extension = matches.get(0);
        return resource(images.resolve(id + extension), extension);
    }

    public ResponseEntity<Resource> readLegacy(Long docId, Long userId, String source, String version) {
        Doc doc = version == null ? documents.requireDocView(docId, userId) : documents.requireDocWrite(docId, userId);
        String relative = legacyRelative(source);
        Integer registered = jdbc.queryForObject("SELECT COUNT(*) FROM doc_legacy_image WHERE doc_id=? AND source_hash=?",
                Integer.class, docId, CollabOperations.digest(source));
        if (registered == null || registered == 0) throw denied();
        if (!references(doc, version, "image", source)) throw denied();
        try {
            Path file = legacy.resolve(relative).toRealPath();
            if (!file.startsWith(legacy.toRealPath())) throw denied();
            return resource(file, relative.substring(relative.lastIndexOf('.')));
        } catch (IOException e) {
            throw denied();
        }
    }

    public boolean references(Doc doc, String version, String type, String value) {
        return collab.call("contains-asset", Map.of(
                "docId", doc.getId().toString(), "room", doc.getCollabKey(),
                "version", version == null ? "" : version, "type", type, "value", value))
                .path("found").asBoolean(false);
    }

    private String legacyRelative(String source) {
        if (source == null || source.length() > 1024) throw denied();
        String location;
        try {
            var uri = URI.create(source);
            if (uri.isAbsolute() && !("http".equalsIgnoreCase(uri.getScheme())
                    || "https".equalsIgnoreCase(uri.getScheme()))) throw denied();
            location = uri.getPath();
        } catch (IllegalArgumentException e) {
            throw denied();
        }
        if (location == null) throw denied();
        String prefix = location.startsWith("/scofendoc/files/") ? "/scofendoc/files/" : "/files/";
        if (!location.startsWith(prefix)) throw denied();
        String relative = location.substring(prefix.length());
        // URL paths are decoded before validation; each segment is constrained to a file or directory name.
        if (relative.isBlank() || relative.indexOf('\\') >= 0 ||
                java.util.Arrays.stream(relative.split("/", -1)).anyMatch(
                        part -> part.isBlank() || part.startsWith(".") || part.chars().anyMatch(Character::isISOControl))) {
            throw denied();
        }
        int dot = relative.lastIndexOf('.');
        if (dot <= relative.lastIndexOf('/')) throw denied();
        imageType(relative.substring(dot));
        return relative;
    }

    private ResponseEntity<Resource> resource(Path file, String extension) {
        if (!Files.isRegularFile(file)) throw denied();
        return ResponseEntity.ok().contentType(imageType(extension)).cacheControl(CacheControl.noStore())
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'")
                .body(new FileSystemResource(file));
    }

    private MediaType imageType(String extension) {
        return switch (extension.toLowerCase(java.util.Locale.ROOT)) {
            case ".png" -> MediaType.IMAGE_PNG;
            case ".jpg", ".jpeg" -> MediaType.IMAGE_JPEG;
            case ".gif" -> MediaType.IMAGE_GIF;
            case ".svg" -> MediaType.parseMediaType("image/svg+xml");
            case ".webp", ".bmp" -> MediaType.parseMediaType("image/" + extension.substring(1).toLowerCase(java.util.Locale.ROOT));
            default -> throw denied();
        };
    }

    private ForbiddenException denied() { return new ForbiddenException("图片不存在或无权访问"); }
}
