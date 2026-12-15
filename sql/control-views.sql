-- Apply after controls.sql, only with separate tenant-change authorization.
-- Views keep decimal, bigint and UUID fields exact across the JSON boundary.
CREATE OR ALTER VIEW dbo.app_control_revision AS
SELECT CONVERT(varchar(20), revision) AS revision
FROM dbo.control_revision WHERE id = 1;
GO
CREATE OR ALTER VIEW dbo.app_control_snapshot AS
SELECT CONVERT(varchar(20), r.revision) AS revision,
    (SELECT
        JSON_QUERY((SELECT CONVERT(varchar(36), id) AS id, repo, project_id, wbs, customer,
                    CONVERT(char(10), valid_from, 23) AS valid_from,
                    CONVERT(char(10), valid_to, 23) AS valid_to
                    FROM dbo.repo_project_map ORDER BY id FOR JSON PATH, INCLUDE_NULL_VALUES)) AS mappings,
        JSON_QUERY((SELECT CONVERT(varchar(36), id) AS id, project_id, period,
                    CONVERT(varchar(40), baseline_hours) AS baseline_hours,
                    CONVERT(varchar(40), actual_hours) AS actual_hours,
                    CONVERT(varchar(40), rate) AS rate, status
                    FROM dbo.value_fact ORDER BY id FOR JSON PATH)) AS [values],
        JSON_QUERY((SELECT CONVERT(varchar(36), id) AS id,
                    CONVERT(char(10), valid_from, 23) AS valid_from,
                    CONVERT(char(10), valid_to, 23) AS valid_to,
                    CONVERT(varchar(40), price) AS price, status
                    FROM dbo.pricing_config ORDER BY id FOR JSON PATH, INCLUDE_NULL_VALUES)) AS pricing,
        JSON_QUERY((SELECT CONVERT(varchar(36), id) AS id, enterprise, period,
                    CONVERT(varchar(40), usd) AS usd, currency, basis, approval_reference, approval
                    FROM dbo.invoice_approval ORDER BY id FOR JSON PATH)) AS invoices
     FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) AS payload
FROM dbo.control_revision r WHERE r.id = 1;
GO
-- Analyst group: SELECT on these two views only; never grant view/source DML.
-- Notebook and guarded Functions retain the narrower table grants in controls.sql.
