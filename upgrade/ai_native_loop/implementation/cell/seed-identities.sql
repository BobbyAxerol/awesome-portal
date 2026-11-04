-- AI Native dev cell identity seed (S12 P5, DX-319; A2 §6.3, §6.4).
-- Runs only in the cell's own disposable database through `cell.sh seed`,
-- never in a branch migration. It writes identity configuration only:
-- cell-researcher becomes a MEMBER of cell-admin's personal workspace, which
-- the Control API creates on cell-admin's first authenticated request.
-- cell-outsider stays outside; cell-revoked is revoked by the journeys through
-- the real account lifecycle / logout path, not here. Nothing in research.*,
-- ai_native.* or any run / evidence table is touched.
BEGIN;
DO $$
DECLARE admin_ws text;
BEGIN
  SELECT w.workspace_id INTO admin_ws
    FROM workspaces w JOIN portal_users u ON u.user_id = w.owner_user_id
   WHERE u.username = 'cell-admin';
  IF admin_ws IS NULL THEN
    RAISE EXCEPTION 'cell-admin has no personal workspace yet: sign in once as cell-admin, then rerun';
  END IF;
  INSERT INTO workspace_members (workspace_id, user_id, role)
  SELECT admin_ws, u.user_id, 'MEMBER' FROM portal_users u WHERE u.username = 'cell-researcher'
  ON CONFLICT (workspace_id, user_id) DO NOTHING;
END $$;
SELECT u.username, m.role FROM workspace_members m JOIN portal_users u USING (user_id)
 WHERE m.workspace_id = (SELECT w.workspace_id FROM workspaces w JOIN portal_users a ON a.user_id = w.owner_user_id WHERE a.username = 'cell-admin')
 ORDER BY u.username;
COMMIT;
