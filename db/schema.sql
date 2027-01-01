-- PrintFlow — MySQL schema (mirrors the CAP `pdfforms` model)
-- Run once:  mysql -u <user> -p <database> < db/schema.sql

CREATE TABLE IF NOT EXISTS `Templates` (
  `ID`               CHAR(36)     NOT NULL,
  `tenantId`         VARCHAR(64)  NOT NULL DEFAULT 'default',
  `name`             VARCHAR(100) NOT NULL,
  `description`      VARCHAR(500) NULL,
  `documentType`     VARCHAR(50)  NULL,
  `status`           VARCHAR(20)  NOT NULL DEFAULT 'DRAFT',
  `activeVersion_ID` CHAR(36)     NULL,
  `fileNamePattern`  VARCHAR(200) NULL,
  `defaultLocale`    VARCHAR(20)  NULL,
  `createdAt`        DATETIME(3)  NULL,
  `createdBy`        VARCHAR(100) NULL,
  `modifiedAt`       DATETIME(3)  NULL,
  `modifiedBy`       VARCHAR(100) NULL,
  PRIMARY KEY (`ID`),
  KEY `idx_templates_tenant_name` (`tenantId`, `name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `TemplateVersions` (
  `ID`             CHAR(36)    NOT NULL,
  `template_ID`    CHAR(36)    NOT NULL,
  `version`        INT         NOT NULL DEFAULT 1,
  `status`         VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
  `layoutJson`     LONGTEXT    NULL,
  `sampleDataJson` LONGTEXT    NULL,
  `sampleDatasets` LONGTEXT    NULL,
  `createdAt`      DATETIME(3) NULL,
  `createdBy`      VARCHAR(100) NULL,
  `modifiedAt`     DATETIME(3) NULL,
  `modifiedBy`     VARCHAR(100) NULL,
  PRIMARY KEY (`ID`),
  KEY `idx_versions_template` (`template_ID`, `version`),
  CONSTRAINT `fk_versions_template` FOREIGN KEY (`template_ID`)
    REFERENCES `Templates` (`ID`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `Blocks` (
  `ID`         CHAR(36)     NOT NULL,
  `tenantId`   VARCHAR(64)  NOT NULL DEFAULT 'default',
  `name`       VARCHAR(100) NOT NULL,
  `windowJson` LONGTEXT     NULL,
  `createdAt`  DATETIME(3)  NULL,
  `createdBy`  VARCHAR(100) NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `VersionEvents` (
  `ID`                 CHAR(36)     NOT NULL,
  `tenantId`           VARCHAR(64)  NOT NULL DEFAULT 'default',
  `templateVersion_ID` CHAR(36)     NULL,
  `action`             VARCHAR(40)  NULL,
  `comment`            VARCHAR(500) NULL,
  `createdAt`          DATETIME(3)  NULL DEFAULT CURRENT_TIMESTAMP(3),
  `createdBy`          VARCHAR(100) NULL,
  PRIMARY KEY (`ID`),
  KEY `idx_events_version` (`templateVersion_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `Assets` (
  `ID`        CHAR(36)     NOT NULL,
  `tenantId`  VARCHAR(64)  NOT NULL DEFAULT 'default',
  `fileName`  VARCHAR(255) NOT NULL,
  `mimeType`  VARCHAR(100) NULL,
  `content`   LONGBLOB     NULL,
  `size`      INT          NULL,
  `createdAt` DATETIME(3)  NULL,
  `createdBy` VARCHAR(100) NULL,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `GenerationLogs` (
  `ID`                 CHAR(36)      NOT NULL,
  `tenantId`           VARCHAR(64)   NOT NULL DEFAULT 'default',
  `template_ID`        CHAR(36)      NULL,
  `templateVersion_ID` CHAR(36)      NULL,
  `requestId`          CHAR(36)      NULL,
  `status`             VARCHAR(20)   NULL,
  `durationMs`         INT           NULL,
  `errorCode`          VARCHAR(60)   NULL,
  `errorMessage`       VARCHAR(2000) NULL,
  `createdAt`          DATETIME(3)   NULL,
  `createdBy`          VARCHAR(100)  NULL,
  PRIMARY KEY (`ID`),
  KEY `idx_logs_created` (`createdAt`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `RoutingRules` (
  `ID`              CHAR(36)      NOT NULL,
  `tenantId`        VARCHAR(64)   NOT NULL DEFAULT 'default',
  `ownerTemplateId` CHAR(36)      NULL,
  `name`            VARCHAR(100)  NOT NULL,
  `priority`        INT           NOT NULL DEFAULT 100,
  `condition`       VARCHAR(500)  NULL,
  `actionType`      VARCHAR(50)   NULL,
  `configJson`      VARCHAR(2000) NULL,
  `active`          TINYINT(1)    NOT NULL DEFAULT 1,
  `stopProcessing`  TINYINT(1)    NOT NULL DEFAULT 0,
  PRIMARY KEY (`ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `TemplateRules` (
  `ID`          CHAR(36)   NOT NULL,
  `tenantId`    VARCHAR(64) NOT NULL DEFAULT 'default',
  `template_ID` CHAR(36)   NOT NULL,
  `rule_ID`     CHAR(36)   NOT NULL,
  `enabled`     TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`ID`),
  KEY `idx_tplrules_template` (`template_ID`),
  KEY `idx_tplrules_rule` (`rule_ID`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `DemoKeys` (
  `ID`             CHAR(36)     NOT NULL,
  `email`          VARCHAR(255) NOT NULL,
  `firstName`      VARCHAR(100) NOT NULL,
  `lastName`       VARCHAR(100) NOT NULL,
  `company`        VARCHAR(150) NULL,
  `apiKey`         VARCHAR(80)  NOT NULL,
  `usedGenerations` INT         NOT NULL DEFAULT 0,
  `maxGenerations` INT          NOT NULL DEFAULT 50,
  `maxTemplates`   INT          NOT NULL DEFAULT 5,
  `active`         TINYINT(1)   NOT NULL DEFAULT 1,
  `status`         VARCHAR(20)  NOT NULL DEFAULT 'APPROVED',
  `approvalToken`  VARCHAR(64)  NULL,
  `approvedAt`     DATETIME(3)  NULL,
  `requestIp`      VARCHAR(64)  NULL,
  `createdAt`      DATETIME(3)  NULL,
  `lastUsedAt`     DATETIME(3)  NULL,
  PRIMARY KEY (`ID`),
  UNIQUE KEY `uq_demokeys_email` (`email`),
  UNIQUE KEY `uq_demokeys_key` (`apiKey`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- addresses that may not request a demo key (admin console: Block)
CREATE TABLE IF NOT EXISTS `DemoBlocklist` (
  `email`          VARCHAR(255) NOT NULL,
  `reason`         VARCHAR(255) NULL,
  `createdAt`      DATETIME(3)  NULL,
  PRIMARY KEY (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
