package com.scofendoc.controller;

import com.scofendoc.security.CurrentUser;
import com.scofendoc.service.CollabOperations;
import com.scofendoc.service.DocumentService;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.ResponseEntity;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.XMLConstants;
import org.xml.sax.InputSource;
import org.xml.sax.helpers.DefaultHandler;
import java.io.StringReader;
import java.nio.ByteBuffer;
import java.util.Base64;
import java.util.Map;

@RestController
public class WhiteboardController {
    private final DocumentService documents;
    private final CollabOperations collab;
    public WhiteboardController(DocumentService documents, CollabOperations collab) {
        this.documents = documents; this.collab = collab;
    }
    public record Save(String room, long revision, String title, String xml, String preview) {}

    @PutMapping("/api/docs/{docId}/whiteboards/{boardId}")
    @Transactional
    public ResponseEntity<?> save(@PathVariable Long docId, @PathVariable String boardId, @RequestBody Save data) {
        var user = CurrentUser.id();
        documents.lockDocWrite(docId, user);
        var doc = documents.requireDocWrite(docId, user);
        if (!doc.getCollabKey().equals(data.room()))
            return ResponseEntity.status(409).body(Map.of("error", "文档版本已切换，请下载草稿后重新打开画板"));
        if (!boardId.matches("[a-f0-9]{32}") || data.revision() < 0 || data.revision() > Integer.MAX_VALUE)
            throw new IllegalArgumentException("画板标识或版本无效");
        validate(data);
        var result = collab.call("/internal/whiteboard-save", Map.of(
                "docId", docId.toString(), "room", doc.getCollabKey(), "actor", user.toString(),
                "boardId", boardId, "revision", data.revision(), "title", data.title(),
                "xml", data.xml(), "preview", data.preview()));
        if (result.has("conflict")) return ResponseEntity.status(409).body(Map.of("error", result.path("conflict").asText()));
        return ResponseEntity.ok(result);
    }

    private static void validate(Save data) {
        if (data.title() == null || data.title().length() > 120 || data.xml() == null || data.xml().length() > 1024 * 1024
                || data.preview() == null || data.preview().length() > 1024 * 1024
                || !data.preview().startsWith("data:image/png;base64,"))
            throw new IllegalArgumentException("画板源图或预览过大（单项上限 1 MB）");
        try {
            var factory = DocumentBuilderFactory.newInstance();
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
            factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_SCHEMA, "");
            factory.setXIncludeAware(false); factory.setExpandEntityReferences(false);
            var builder = factory.newDocumentBuilder(); builder.setErrorHandler(new DefaultHandler());
            var root = builder.parse(new InputSource(new StringReader(data.xml()))).getDocumentElement().getTagName();
            if (!root.equals("mxfile") && !root.equals("mxGraphModel")) throw new IllegalArgumentException();
            var bytes = Base64.getDecoder().decode(data.preview().substring("data:image/png;base64,".length()));
            if (bytes.length < 24 || bytes.length > 768 * 1024
                    || ByteBuffer.wrap(bytes).getLong() != 0x89504e470d0a1a0aL) throw new IllegalArgumentException();
            var dimensions = ByteBuffer.wrap(bytes, 16, 8);
            long width = dimensions.getInt(), height = dimensions.getInt();
            if (width <= 0 || height <= 0 || width > 16384 || height > 16384 || width * height > 16_000_000)
                throw new IllegalArgumentException();
        } catch (Exception e) { throw new IllegalArgumentException("画板格式无效，请使用编辑器生成的源图和 PNG 预览"); }
    }
}
