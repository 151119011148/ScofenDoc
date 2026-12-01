package com.scofendoc.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.Map;
import java.util.HashMap;

@Service
public class DocumentPreferences {
    public record Preference(boolean favorite, LocalDateTime visitedAt) {}
    private final JdbcTemplate jdbc;

    public DocumentPreferences(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public Map<Long, Preference> ofUser(Long user) {
        var result = new HashMap<Long, Preference>();
        jdbc.query("SELECT doc_id,favorite,visited_at FROM doc_user_state WHERE user_id=?", row -> {
            result.put(row.getLong(1), new Preference(row.getBoolean(2), row.getObject(3, LocalDateTime.class)));
        }, user);
        return result;
    }

    public boolean isFavorite(Long doc, Long user) {
        return jdbc.queryForList("SELECT favorite FROM doc_user_state WHERE user_id=? AND doc_id=?",
                Boolean.class, user, doc).contains(true);
    }

    public void favorite(Long doc, Long user, boolean favorite) {
        jdbc.update("""
                INSERT INTO doc_user_state(user_id,doc_id,favorite) VALUES (?,?,?)
                ON DUPLICATE KEY UPDATE favorite=?
                """, user, doc, favorite, favorite);
    }

    public void visit(Long doc, Long user) {
        jdbc.update("""
                INSERT INTO doc_user_state(user_id,doc_id,visited_at) VALUES (?,?,CURRENT_TIMESTAMP(6))
                ON DUPLICATE KEY UPDATE visited_at=CURRENT_TIMESTAMP(6)
                """, user, doc);
    }
}
