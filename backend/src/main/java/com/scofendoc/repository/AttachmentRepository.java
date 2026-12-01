package com.scofendoc.repository;

import com.scofendoc.entity.Attachment;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;

public interface AttachmentRepository extends JpaRepository<Attachment, Long> {
    List<Attachment> findByDocIdAndRemovedFalseOrderByIdDesc(Long docId);

    long countByDocIdAndRemovedFalse(Long docId);

    @Query("""
            select a.docId as docId, count(a) as total from Attachment a, Doc d
            where a.docId = d.id and d.workspaceId = :space and d.deleted = false and a.removed = false
            group by a.docId
            """)
    List<DocCount> countByWorkspace(@Param("space") Long workspaceId);

    interface DocCount {
        Long getDocId();
        Long getTotal();
    }
}
