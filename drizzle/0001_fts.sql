-- Full-text (BM25) index over chunks. External-content FTS5 table kept in sync by triggers.
CREATE VIRTUAL TABLE `chunks_fts` USING fts5(
  `title`,
  `content`,
  content='chunks',
  content_rowid='id',
  tokenize='porter unicode61 remove_diacritics 2'
);
--> statement-breakpoint
CREATE TRIGGER `chunks_fts_ai` AFTER INSERT ON `chunks` BEGIN
  INSERT INTO `chunks_fts`(rowid, `title`, `content`) VALUES (new.id, new.title, new.content);
END;
--> statement-breakpoint
CREATE TRIGGER `chunks_fts_ad` AFTER DELETE ON `chunks` BEGIN
  INSERT INTO `chunks_fts`(`chunks_fts`, rowid, `title`, `content`) VALUES ('delete', old.id, old.title, old.content);
END;
--> statement-breakpoint
CREATE TRIGGER `chunks_fts_au` AFTER UPDATE OF `title`, `content` ON `chunks` BEGIN
  INSERT INTO `chunks_fts`(`chunks_fts`, rowid, `title`, `content`) VALUES ('delete', old.id, old.title, old.content);
  INSERT INTO `chunks_fts`(rowid, `title`, `content`) VALUES (new.id, new.title, new.content);
END;
