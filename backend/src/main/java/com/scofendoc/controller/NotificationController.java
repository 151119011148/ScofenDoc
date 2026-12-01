package com.scofendoc.controller;

import com.scofendoc.security.CurrentUser;
import com.scofendoc.service.DocumentNotifications;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api")
public class NotificationController {
    private final DocumentNotifications notifications;

    public NotificationController(DocumentNotifications notifications) { this.notifications = notifications; }

    @GetMapping("/docs/{doc}/mention-candidates")
    public List<DocumentNotifications.MentionCandidate> candidates(@PathVariable Long doc) {
        return notifications.candidates(doc, CurrentUser.id());
    }

    @PostMapping("/docs/{doc}/mentions")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void mention(@PathVariable Long doc, @RequestBody Mention request) {
        notifications.mention(doc, CurrentUser.id(), request.threadId(), request.body());
    }

    @GetMapping("/notifications")
    public List<DocumentNotifications.Notice> notices() { return notifications.list(CurrentUser.id()); }

    @PostMapping("/notifications/{id}/read")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void read(@PathVariable Long id) { notifications.read(id, CurrentUser.id()); }

    public record Mention(String threadId, String body) {}
}
