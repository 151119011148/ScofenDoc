package com.scofendoc.service;

import com.scofendoc.repository.DocRepository;
import com.scofendoc.repository.UserRepository;
import com.scofendoc.security.ForbiddenException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.regex.Pattern;

@Service
public class DocumentNotifications {
    private static final Pattern MENTION = Pattern.compile("(?<![\\p{L}\\p{N}._@-])@([\\p{L}\\p{N}_.-]{1,64})");
    private final DocumentService documents;
    private final DocumentAccess access;
    private final DocRepository docs;
    private final UserRepository users;
    private final JdbcTemplate jdbc;

    public DocumentNotifications(DocumentService documents, DocumentAccess access,
                                 DocRepository docs, UserRepository users, JdbcTemplate jdbc) {
        this.documents = documents;
        this.access = access;
        this.docs = docs;
        this.users = users;
        this.jdbc = jdbc;
    }

    public record Notice(Long id, Long docId, String title, String actor, String threadId,
                         LocalDateTime createdAt, boolean read) {}
    public record MentionCandidate(Long userId, String username, String displayName) {}

    public List<MentionCandidate> candidates(Long id, Long actor) {
        var doc = documents.requireDocWrite(id, actor);
        return jdbc.query("""
                SELECT u.id,u.username,u.display_name FROM app_user u
                WHERE u.id<>? AND (EXISTS (SELECT 1 FROM workspace_member w WHERE w.workspace_id=? AND w.user_id=u.id)
                    OR EXISTS (SELECT 1 FROM doc_collaborator c WHERE c.doc_id=? AND c.user_id=u.id)
                    OR EXISTS (SELECT 1 FROM doc_share_redemption r JOIN doc_share_link l ON l.id=r.link_id
                        WHERE l.doc_id=? AND r.user_id=u.id AND l.expires_at>?))
                ORDER BY u.username LIMIT 250
                """, (r,n) -> new MentionCandidate(r.getLong(1), r.getString(2), r.getString(3)),
                actor, doc.getWorkspaceId(), id, id, Timestamp.from(Instant.now()));
    }

    public void mention(Long id, Long actor, String threadId, String body) {
        var doc = documents.requireDocWrite(id, actor);
        if (threadId == null || !threadId.matches("[a-zA-Z0-9_-]{1,64}") || body == null || body.length() > 6000) {
            throw new IllegalArgumentException("批注提醒格式无效");
        }
        var names = new LinkedHashSet<String>();
        var matcher = MENTION.matcher(body);
        while (names.size() < 12 && matcher.find()) names.add(matcher.group(1));
        for (String name : names) {
            users.findByUsername(name).ifPresent(user -> {
                if (actor.equals(user.getId()) || access.role(doc, user.getId()) == null) return;
                jdbc.update("""
                        INSERT INTO doc_notification(user_id,actor_id,doc_id,thread_id) VALUES (?,?,?,?)
                        ON DUPLICATE KEY UPDATE actor_id=?,created_at=CURRENT_TIMESTAMP(6),read_at=NULL
                        """, user.getId(), actor, id, threadId, actor);
            });
        }
    }

    public List<Notice> list(Long actor) {
        var matches = jdbc.query("""
                SELECT n.id,n.doc_id,d.title,COALESCE(u.display_name,'原协作者'),n.thread_id,n.created_at,n.read_at
                FROM doc_notification n JOIN doc d ON n.doc_id=d.id LEFT JOIN app_user u ON n.actor_id=u.id
                WHERE n.user_id=? AND d.deleted=b'0' ORDER BY n.created_at DESC,n.id DESC LIMIT 150
                """, (r,n) -> new Notice(r.getLong(1), r.getLong(2), r.getString(3), r.getString(4), r.getString(5),
                r.getObject(6, LocalDateTime.class), r.getTimestamp(7) != null), actor);
        return matches.stream().filter(notice -> docs.findByIdAndDeletedFalse(notice.docId())
                        .filter(doc -> access.role(doc, actor) != null).isPresent())
                .limit(50).toList();
    }

    public void read(Long id, Long actor) {
        jdbc.update("UPDATE doc_notification SET read_at=CURRENT_TIMESTAMP(6) WHERE id=? AND user_id=?", id, actor);
    }
}
