-- Apply only after separate authorization to create/change Fabric resources.
SET XACT_ABORT ON;
BEGIN TRANSACTION;
IF OBJECT_ID('dbo.control_revision') IS NULL
BEGIN
    CREATE TABLE dbo.control_revision (
        id int NOT NULL PRIMARY KEY CHECK (id = 1),
        revision bigint NOT NULL CHECK (revision >= 0)
    );
    INSERT dbo.control_revision VALUES (1, 0);
END;
IF OBJECT_ID('dbo.repo_project_map') IS NULL
    CREATE TABLE dbo.repo_project_map (
        id uniqueidentifier NOT NULL PRIMARY KEY,
        repo nvarchar(300) NOT NULL,
        project_id nvarchar(120) NOT NULL CHECK (project_id <> 'UNASSIGNED'),
        wbs nvarchar(120) NOT NULL,
        customer nvarchar(200) NOT NULL,
        valid_from date NOT NULL,
        valid_to date NULL,
        revision bigint NOT NULL,
        CONSTRAINT repo_project_interval CHECK (valid_to IS NULL OR valid_to > valid_from),
        CONSTRAINT repo_project_start UNIQUE (repo, valid_from)
    );
IF OBJECT_ID('dbo.value_fact') IS NULL
    CREATE TABLE dbo.value_fact (
        id uniqueidentifier NOT NULL PRIMARY KEY,
        project_id nvarchar(120) NOT NULL CHECK (project_id <> 'UNASSIGNED'),
        period char(7) NOT NULL,
        baseline_hours decimal(18,6) NOT NULL CHECK (baseline_hours >= 0),
        actual_hours decimal(18,6) NOT NULL CHECK (actual_hours >= 0),
        hours_avoided AS (baseline_hours - actual_hours),
        rate decimal(18,6) NOT NULL CHECK (rate >= 0),
        status nvarchar(12) NOT NULL CHECK (status IN ('measured','estimated','booked')),
        revision bigint NOT NULL,
        CONSTRAINT value_period_status UNIQUE (project_id, period, status)
    );
IF OBJECT_ID('dbo.pricing_config') IS NULL
    CREATE TABLE dbo.pricing_config (
        id uniqueidentifier NOT NULL PRIMARY KEY,
        valid_from date NOT NULL UNIQUE,
        valid_to date NULL,
        price decimal(18,6) NOT NULL CHECK (price >= 0),
        status nvarchar(12) NOT NULL CHECK (status = 'measured'),
        revision bigint NOT NULL,
        CONSTRAINT price_interval CHECK (valid_to IS NULL OR valid_to > valid_from)
    );
IF OBJECT_ID('dbo.control_audit') IS NULL
    CREATE TABLE dbo.control_audit (
        request_id uniqueidentifier NOT NULL PRIMARY KEY,
        revision bigint NOT NULL UNIQUE,
        kind nvarchar(12) NOT NULL,
        body_hash char(64) NOT NULL,
        actor nvarchar(200) NOT NULL,
        changed_at datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
        row_count int NOT NULL,
        before_json nvarchar(max) NOT NULL,
        after_json nvarchar(max) NOT NULL
    );
IF OBJECT_ID('dbo.invoice_approval') IS NULL
    CREATE TABLE dbo.invoice_approval (
        id uniqueidentifier NOT NULL PRIMARY KEY,
        enterprise nvarchar(200) NOT NULL,
        period char(7) NOT NULL,
        usd decimal(18,2) NOT NULL CHECK (usd >= 0),
        currency char(3) NOT NULL CHECK (currency = 'USD'),
        basis nvarchar(40) NOT NULL CHECK (basis = 'copilot-ai-credit-only'),
        approval_reference nvarchar(200) NOT NULL,
        approval nvarchar(20) NOT NULL CHECK (approval = 'FINANCE_APPROVED'),
        approved_by nvarchar(200) NOT NULL,
        approved_at datetime2 NOT NULL DEFAULT SYSUTCDATETIME(),
        revision bigint NOT NULL,
        CONSTRAINT invoice_reference UNIQUE (enterprise, period, approval_reference)
    );
COMMIT;

-- Grant the approved analyst Entra group SELECT only on the two projection
-- views in control-views.sql. No analyst DML or reader access to control_audit.
-- The guarded Functions identity requires SELECT/INSERT/UPDATE/DELETE on controls,
-- SELECT/UPDATE on control_revision, and SELECT/INSERT on control_audit.
-- The notebook identity needs SELECT on controls and control_revision only.
-- Invoice approvals: notebook SELECT; guarded Functions SELECT/INSERT only,
-- never UPDATE/DELETE. App administrators attest finance approval explicitly.
-- Do not grant db_owner to application or notebook identities.
