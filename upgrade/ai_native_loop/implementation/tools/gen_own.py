# Generator for tmp/ai-native-impl/OWNERSHIP_AND_GAPS.md (package B, ANX-00 pre-baseline)
import collections, sys

OUT = sys.argv[1]

# ---- SNAP locators -------------------------------------------------------
OA = "SNAP:packages/contracts/openapi/"
L = dict(
    CANCEL=OA + "research-progress.openapi.json:78 researchProgressCancelV1",
    ALPHAS=OA + "research-alpha-import.openapi.json:11 researchAlphaRegistryListV1",
    DESC="SNAP:apps/control-api/src/research/journey.descriptor.v2.ts:5",
    DESC_RR="SNAP:apps/control-api/src/research/journey.descriptor.v2.ts:16",
    DESC_FRAG="SNAP:apps/control-api/src/research/journey.descriptor.v2.ts:43",
    ATLAS=OA + "research-foundation.openapi.json:112 researchEngineAtlasGetV1",
    NOSRC=OA + "research-foundation.openapi.json:6",
    RUNC=OA + "research-run-create.openapi.json:19 researchRunCreateV1",
    INTENT=OA + "research-run-create.openapi.json:206 RunCreateRequest.client_intent_id",
    REPLAYED=OA + "research-run-create.openapi.json:257 RunCreateResponse.replayed",
    IDEM="SNAP:apps/control-api/src/research/run-create.service.ts:311",
    PREF=OA + "research-preflight.openapi.json:19 researchPreflightCreateV1",
    DS=OA + "research-preflight.openapi.json:114 researchDatasetCatalogGetV1",
    SERIES="SNAP:apps/portal/backend/src/portal_api/api/routes_data.py:59",
    EVID=OA + "research-evidence.openapi.json:68 EvidenceHub",
    EVSER=OA + "research-evidence.openapi.json:23 researchEvidenceSeriesGetV1",
    REPLAY=OA + "research-replay.openapi.json:11 researchReplayDetailGetV1",
    CSREPLAY=OA + "research-current-source.openapi.json:56 researchCurrentSourceReplayTransitionsGetV1",
    REG=OA + "research-alpha-import.openapi.json:62 researchAlphaImportRegisterV1",
    PARSE=OA + "research-alpha-import.openapi.json:27 researchAlphaImportParseV1",
    LIN=OA + "research-attempt-lineage.openapi.json:11 researchAttemptLineageGetV1",
    RSPEC=OA + "research-progress.openapi.json:62 researchRunRequestedSpecGetV1",
    SCHED="SNAP:apps/control-api/migrations/1723680000039_research-durable-scheduler.sql",
    XADM="SNAP:apps/control-api/migrations/1723680000014_execution-shared-admission.sql",
)

BE = "PACK:docs/03_BACKEND_DEPENDENCIES.md"
HO = "PACK:docs/06_HANDOFF.md"
AC = "PACK:docs/05_ACCEPTANCE.md"
PW = "PACK:docs/04_PORTAL_WIRING.md"

# ---- 2. AN-BE table ---------------------------------------------------------
# id | pack summary | owner | category | ANX | what T builds | what stays with Bobby and why
ANBE = [
 ("AN-BE-01", "Preview of source / helpers on the same loader, bounded sandbox, returns target / series; v4.0 extends it to E1 scratchpad validation (" + BE + " §1)",
  "T", "T_IN_SCOPE", "ANX-03 (E1), ANX-04 (preview)",
  "Server-side preview and analysis workers in the AI Native namespace, stale last-good preview, target / indicator series; OD-4 answered by V11 §8.1 Market context / Preview and §6.5 no JS port as truth",
  "Loader / analyzer extension point if not exposed, engine semantics: V11 §2.1 row Analysis Scratchpad, §4.3 QuantBT engine; sibling INTEGRATION_GAPS BR-05"),
 ("AN-BE-02", "UX probe through the existing fixed recipe, full binding and receipt kept (" + BE + " §1)",
  "T", "T_IN_SCOPE", "ANX-05",
  "Probe node, dispatch intent, approval binding, consumer of " + L["PREF"] + " and " + L["RUNC"],
  "Recipes, preflight and run admission semantics; producer lookup for reconcile = item 25: V11 §4.3 Backtest Loop row, §2.1 row Experiment compiler"),
 ("AN-BE-03", "Open imported routes per qualification (" + BE + " §1; O01, OD-2)",
  "Q", "OPTIONAL_DISABLED", "none in core; typed capability display ANX-00/01",
  "Typed capability chip from " + L["ATLAS"] + "; PROFILE_NOT_OPENED rendered, never loosened",
  "Route / profile opening, native route adapters, qualification: V11 §4.3 QuantBT engine and Backtest Loop rows, §16.3 last paragraph"),
 ("AN-BE-04", "Approved arithmetic helpers in the grammar (" + BE + " §1; O02, OD-3)",
  "Q", "OPTIONAL_DISABLED", "none in core",
  "Library stays typed NOT_AVAILABLE; helpers read from the alpha source through the existing analyzer",
  "Grammar and analyzer semantics: V11 §4.3 QuantBT engine endpoint semantics, §16.3 engine semantics"),
 ("AN-BE-05", "Agent backend under the existing actor / session; delegation and MCP reviewed separately (" + BE + " §1)",
  "T", "T_IN_SCOPE", "ANX-01",
  "Auth consumer of the Portal session, tool gateway ACL per effect class, no credential in prompt; OD-1 answered by V11 §13.1",
  "Login / SSO, base roles, any new delegation mechanism: V11 §13.1, §4.3 Platform row; delegated research O04 stays OPTIONAL_DISABLED"),
 ("AN-BE-06", "Bars / viewport data contract, dataset binding, warmup / gaps (" + BE + " §1)",
  "T", "T_IN_SCOPE", "ANX-03",
  "Market-context resolver and viewport adapter over " + L["DS"] + " and " + L["SERIES"] + ", gaps, warmup, snapshot refs",
  "Resample / clock semantics recorded in runs, loader: V11 §8.1 Market context row, §2.1 Analysis row. Note: catalog-v2 / symbols / bar-metadata of " + BE + " §2 not found in SNAP"),
 ("AN-BE-07", "Plot Binding, source mapping, chart patches; trace as an advanced part (" + BE + " §1)",
  "T", "T_IN_SCOPE", "ANX-04",
  "Authoring / Studies: draft revisions, plot binding, source to plot linking, CAS; trace part = O03 OPTIONAL_DISABLED",
  "v1 output contract and grammar: V11 §8.1 Authoring row, §4.3 QuantBT engine"),
 ("AN-BE-08", "Detailed read projection for QuantBT events when the source has data (" + BE + " §1)",
  "T (+Q)", "T_IN_SCOPE", "ANX-07",
  "Markers / inspector consumer over " + L["REPLAY"] + " and " + L["CSREPLAY"] + "; never infer fills",
  "Producer of the event projection and any new field: V11 §11.1 Replay row, §4.3 Backtest Loop evidence"),
 ("AN-BE-09", "Task / checkpoint / provider adapter, typed activity (" + BE + " §1)",
  "T (+P)", "T_IN_SCOPE", "ANX-01",
  "Session, task, checkpoint, activity enum, controls, gateway, stream / reconnect, FixtureBridge consumer",
  "Provider adapter internals and model-turn serialization: V11 §2.1 provider rows, §9.2 model exchange loop; sibling BR-03"),
 ("AN-BE-10", "Evidence / context retrieval, decision memory; MCP adapter when opened (" + BE + " §1)",
  "T", "T_IN_SCOPE", "ANX-02, ANX-07",
  "Structured RAG, relations, profile, observation / assessment / decision, coverage manifest; MCP part = O04 / O05 OPTIONAL_DISABLED",
  "Producer semantics of evidence fields: V11 §2.1 RAG row, §11.3"),
 ("AN-BE-11 [ĐỀ XUẤT]", "AN-BE-NEW experiment compiler / plan digest approval, §16.4 group AN-BE-02 (" + BE + " §1 v4.0 notes)",
  "T", "T_IN_SCOPE", "ANX-05, ANX-06",
  "Plan schema, digest, approval and permit record in AI Native, plan revision, remaining plan",
  "Run authority and admission semantics unchanged: V11 §2.1 row Experiment compiler, §4.3"),
 ("AN-BE-12 [ĐỀ XUẤT]", "AN-BE-NEW resource governor, §16.4 group AN-BE-09 (" + BE + " §1 v4.0 notes)",
  "T (+Q)", "T_IN_SCOPE", "ANX-03, ANX-06",
  "AI-side budgets, fair queue for AI work, usage counters, typed quota states",
  "Shared / core governor for manual plus AI admission = item 26: V11 §2.1 row Experiment compiler, §15.1 ANX-03 Bobby column"),
 ("AN-BE-13 [ĐỀ XUẤT]", "AN-BE-NEW exposure ledger, §16.4 group AN-BE-10 (" + BE + " §1 v4.0 notes)",
  "T", "T_IN_SCOPE", "ANX-02, ANX-07",
  "Exposure per evaluation unit with window refs, carried on Branch",
  "Nothing, unless a protected-holdout reveal needs a producer field = item 33: V11 §8.1 Evidence / RAG row"),
 ("AN-BE-14 [ĐỀ XUẤT] or AN-BE-09 sub-item", "AN-BE-NEW tools envelope, no §16.4 group, spans AN-BE-09 / 10 (" + BE + " §1 v4.0 notes)",
  "T (+P)", "T_IN_SCOPE", "ANX-01",
  "Business tool catalog, envelope with task_id / idempotency_key / budget_ref / exposure_ref, usage receipts",
  "Provider tool-call serialization: V11 §2.1 row Provider model-turn"),
]

# ---- 3. Items 1-34 ---------------------------------------------------------
# item | summary | owner | category | ANX | note
ITEMS = [
 ("1", "Business tools catalog + response envelope", "T (+P)", "T_IN_SCOPE", "ANX-01", "= AN-BE-14 [ĐỀ XUẤT]; provider tool-call wire format from the bridge (V11 §9.3)"),
 ("2", "Experiment plan schema + one approval per batch", "T", "T_IN_SCOPE", "ANX-05, ANX-06", "superseded by 19 (" + BE + " §7 notes); = AN-BE-11 [ĐỀ XUẤT]"),
 ("3", "Budget read model + exposure ledger read model", "T", "T_IN_SCOPE", "ANX-02, ANX-03", "AN-BE-12 / AN-BE-13 [ĐỀ XUẤT]; V11 §8.1 User preferences / Usage row"),
 ("4", "Activity enum extension + controls stop / pause / steer / resume / branch", "T", "T_IN_SCOPE", "ANX-01, ANX-06", "absorbs the v1 AN-BE-09 enum block; cancel_run uses item A below"),
 ("5", "Research relations + Alpha Research Profile + capsule read model", "T", "T_IN_SCOPE", "ANX-02, ANX-07", "V11 §12.1 layer 2, §12.3"),
 ("6", "ANX-00 measurement baseline fields", "T", "T_IN_SCOPE", "ANX-00", "V11 §14.10, §15.1 ANX-00; values replace `example · not measured` only after real measurement"),
 ("7", "Error state to reason-code mapping for the 13 labels", "T", "T_IN_SCOPE", "ANX-00, ANX-01", "native QuantBT reason codes pass through unchanged (V11 §8.2)"),
 ("8", "experiments.read_status SKIPPED / FAILED / OUTCOME_UNKNOWN + reconcile", "T (+Q)", "T_IN_SCOPE", "ANX-05", "superseded by 25 for the authority lookup; node states are AI Native"),
 ("9", "Analysis estimate vs usage receipt + next_cursor", "T", "T_IN_SCOPE", "ANX-03", "V11 §8.1 Analysis jobs row"),
 ("10", "Comparability result with difference list", "T", "T_IN_SCOPE", "ANX-06", "V11 §8.1 Experiment domain row"),
 ("11", "Decision supersedes + profile strengths + capsule export policy / redaction count", "T", "T_IN_SCOPE", "ANX-07", "delegated research flag stays OPTIONAL_DISABLED (O04)"),
 ("12", "Receipt refs with lane and open target", "T", "T_IN_SCOPE", "ANX-02", "superseded by 28 for the evidence lane; open target through the AI Native resolver"),
 ("13", "Tools-called audit rows", "T", "T_IN_SCOPE", "ANX-01", "no model reasoning text (V11 §12.10)"),
 ("14", "Binding details object", "T", "T_IN_SCOPE", "ANX-03", "reads dataset_binding_digest etc. from " + L["RUNC"] + " response"),
 ("15", "Event study response + context pack layers", "T", "T_IN_SCOPE", "ANX-03", "V11 §8.1 Market context row; data from " + L["SERIES"] + " [SUY RA] until inventory"),
 ("16", "Comparability diff CONFOUNDED / INSUFFICIENT_BINDING + profile evidence state", "T", "T_IN_SCOPE", "ANX-02, ANX-06", ""),
 ("17", "AI_NATIVE_STATE_AND_CONTEXT_CONTRACT.md", "T", "T_IN_SCOPE", "ANX-00, ANX-01", "V11 §16.2 names STATE_AND_CONTEXT.md"),
 ("18", "AI_NATIVE_API_AND_TOOL_CONTRACT.md", "T (+P)", "T_IN_SCOPE", "ANX-00, ANX-01", "provider-facing parts point to PROVIDER_BRIDGE_CONTRACT owned by Bobby (V11 §16.2)"),
 ("19", "AI_NATIVE_EXPERIMENT_ADMISSION_CONTRACT.md", "T (+Q)", "T_IN_SCOPE", "ANX-05", "compiler / approval / dispatch intent = T; run authority sections cite Bobby producer (items 25, 26)"),
 ("20", "AI_NATIVE_QUANTBT_INTEGRATION.md", "T (+Q)", "T_IN_SCOPE", "ANX-00, ANX-04", "consumer mapping with V11 §11.1 statuses; descriptor patch = item C below"),
 ("21", "AI_NATIVE_ANALYSIS_AND_RESOURCE_POLICY.md", "T (+Q)", "T_IN_SCOPE", "ANX-03", "new infra permission = Bobby (V11 §2.1 Analysis row, §4.5)"),
 ("22", "AI_NATIVE_AGENT_RAG_MEMORY_POLICY.md", "T (+P)", "T_IN_SCOPE", "ANX-01, ANX-02", "provider adapter section is a P contract dependency (V11 §9)"),
 ("23", "AI_NATIVE_ACCEPTANCE_AND_RUNBOOK.md", "T", "T_IN_SCOPE", "ANX-00, ANX-09", "Bobby final acceptance only (V11 §2.1 CI row)"),
 ("24", "G1 authorized source read", "Q", "Q_UPSTREAM_REQUEST", "ANX-04", "no source-read operation in SNAP; " + L["NOSRC"] + " states browsers never receive raw source bytes; gap row proposed, no BR id yet [ĐỀ XUẤT]"),
 ("25", "G2 command dedupe + lookup at the run authority", "Q", "Q_UPSTREAM_REQUEST", "ANX-05", "dedupe partly present: " + L["INTENT"] + ", " + L["REPLAYED"] + ", " + L["IDEM"] + "; lookup without re-POST not found; sibling BR-06"),
 ("26", "G3 aggregate / shared resource admission", "Q", "Q_UPSTREAM_REQUEST", "ANX-03, ANX-05", "research scheduler exists " + L["SCHED"] + "; shared admission seen only for execution " + L["XADM"] + "; inventory decides; gap row proposed [ĐỀ XUẤT]"),
 ("27", "G4 context-aware navigation", "T (+Q)", "T_IN_SCOPE", "ANX-00, ANX-07", "AI Native resolver = T; entry actions inside QuantBT screens = Q patch (V11 §4.2 last paragraph)"),
 ("28", "G5 exact-binding evidence read", "T (+Q)", "T_IN_SCOPE", "ANX-02", "EXISTING_CONFIRMED candidate: " + L["EVID"] + " carries read_authority / revision / availability, " + L["EVSER"] + "; per-window lane fields to inventory, gaps go to Q"),
 ("29", "Contract fixtures shipped with the implementation", "T", "T_IN_SCOPE", "ANX-00", "fixture_only namespace (V11 §6.5)"),
 ("30", "Storage failure and durability", "T", "T_IN_SCOPE", "ANX-01, ANX-03", "V11 §8.3 READY only after durable write"),
 ("31", "Composer attachments and uploads", "T (+Q)", "T_IN_SCOPE", "ANX-01, ANX-03", "storage prefix granted by Bobby (V11 §4.5)"),
 ("32", "Explicit review acknowledgment bound to the proposal digest", "T", "OPTIONAL_DISABLED", "ANX-04", "optional in " + BE + " §7; enable only after a decision"),
 ("33", "Protected holdout view with its own exposure consent", "T (+Q)", "T_IN_SCOPE", "ANX-07", "action + ledger = T; if holdout evidence is not published by the producer, gap to Q"),
 ("34", "Deployment constraints the frontend relies on", "T", "T_IN_SCOPE", "ANX-00", "V11 §2.3, §8.3: no new database technology; maintained as SCOPE_MANIFEST constraints"),
 ("A (§5 v1)", "Run cancel action or not-cancellable flag", "T", "T_IN_SCOPE", "ANX-00", "EXISTING_CONFIRMED candidate: " + L["CANCEL"] + " is ADMIN-only cooperative cancel; UI shows it only when the actor may; non-admin cancel = Q request if wanted"),
 ("B (§5 v3.2)", "Picker list: versions + workspace drafts", "T", "T_IN_SCOPE", "ANX-04", "versions: " + L["ALPHAS"] + " takes workspace_id / alpha_id query; drafts dr_* are AI Native N04"),
 ("C (§5 v3)", "Journey descriptor rev 6, resolver keys, registry screen_ids", "Q (+T)", "Q_UPSTREAM_REQUEST", "ANX-00, ANX-01", "SNAP descriptor revision 3 without AI Native cards " + L["DESC"] + "; additive-wiring row only if SCOPE_MANIFEST lists it (V11 §4.2); sibling BR-09"),
]

# ---- 4a. codex index (49 rows) ---------------------------------------------
# id | new owner | status proposal | basis
CODEX = [
 ("Run cancel", "T", "T closes at ANX-00 inventory", "EXISTING in SNAP: " + L["CANCEL"]),
 ("Picker list", "T", "T closes (versions EXISTING, drafts N04)", L["ALPHAS"]),
 ("Journey rev 6", "Q (+T)", "Bobby decides; T sends descriptor patch request unless SCOPE_MANIFEST allows additive wiring", L["DESC"] + "; V11 §4.2, §16.3"),
 ("AN-BE-01…10", "per §2", "per §2 above", "V11 §8.1"),
 ("(1) Tools envelope", "T (+P)", "T closes", "V11 §8.1 Tool gateway"),
 ("(3) Budget + exposure", "T", "T closes", "V11 §8.1"),
 ("(4) Activity + controls", "T", "T closes", "V11 §7.1, §8.1"),
 ("(5) Relations, profile, capsule", "T", "T closes", "V11 §12.1, §12.3"),
 ("(6) ANX-00 baseline", "T", "T closes", "V11 §14.10"),
 ("(7) Error mapping", "T", "T closes", "V11 §8.2"),
 ("(9) Estimate vs usage", "T", "T closes", "V11 §8.1 Analysis jobs"),
 ("(10) Comparability diff", "T", "T closes", "V11 §8.1 Experiment domain"),
 ("(11) Decisions, strengths, capsule policy", "T", "T closes", "V11 §8.1 Evidence / RAG / Memory"),
 ("(13) Audit rows", "T", "T closes", "V11 §8.1"),
 ("(14) Binding object", "T", "T closes", "V11 §11.2"),
 ("(15) Event study + context pack", "T", "T closes", "V11 §8.1 Market context"),
 ("(16) Confounded diff + evidence state", "T", "T closes", "V11 §8.1"),
 ("(17) State and context contract", "T", "T closes", "V11 §16.2"),
 ("(18) API and tool contract", "T (+P)", "T closes; bridge parts wait for P contract", "V11 §16.2, §9"),
 ("(19) Experiment admission", "T (+Q)", "T closes compiler side; Bobby decides authority side", "V11 §2.1, §4.3"),
 ("(20) QuantBT integration", "T (+Q)", "T closes consumer doc", "V11 §11.1"),
 ("(21) Analysis and resource policy", "T (+Q)", "T closes; Bobby grants infra", "V11 §2.1, §4.5"),
 ("(22) Agent, RAG, memory policy", "T (+P)", "T closes", "V11 §12"),
 ("(23) Acceptance and runbook", "T", "T closes; Bobby final acceptance", "V11 §17, §18"),
 ("(24) G1 source read", "Q", "Bobby decides", L["NOSRC"] + "; V11 §4.3"),
 ("(25) G2 command dedupe", "Q", "Bobby decides lookup; dedupe partly EXISTING", L["INTENT"] + "; V11 §11.5"),
 ("(26) G3 shared admission", "Q", "Bobby decides", L["SCHED"] + "; V11 §2.1"),
 ("(27) G4 navigation", "T (+Q)", "T closes resolver; Bobby patches QuantBT entry actions", "V11 §4.2, §7.3"),
 ("(28) G5 evidence read", "T (+Q)", "T closes consumer; gaps to Bobby", L["EVID"]),
 ("(29) Contract fixtures", "T", "T closes", "V11 §6.5"),
 ("VD-V50-00-1", "T", "T closes (landing read model in AI Native)", "V11 §8.1 Session row"),
 ("VD-V50-01-1", "T (+Q)", "T closes E1 read; execution admission stays Bobby", "V11 §11.1 Atlas row, §6.3 Capability"),
 ("VD-V50-01-3", "T", "T closes (Save brief, CAS)", "V11 §8.1 Session row"),
 ("VD-V50-03-6", "Q (+T)", "Bobby decides native semver reasons; T renders", L["REG"]),
 ("VD-V50-04-1", "T", "T closes", "V11 §8.1 Experiment domain"),
 ("VD-V50-04-2", "T", "T closes", "V11 §8.2 operation_id"),
 ("VD-V50-04-4", "T (+Q)", "T closes AI Native codes; native codes pass through", "V11 §8.2"),
 ("VD-V50-X-11 (codex part)", "Q (+T)", "V11 answers: §16.3 cold entry required; descriptor patch request if protected", L["DESC_RR"] + "; V11 §16.3"),
 ("VD-F00-3", "T", "T closes via resolver; target_fragment exists on cards", L["DESC_FRAG"]),
 ("VD-F00-4", "T", "T closes: Atlas operation found", L["ATLAS"]),
 ("VD-F05-1", "T (+Q)", "T closes via resolver; Q only if Evidence Flow lacks a run-bound route [SUY RA]", "V11 §11.1 Navigation row"),
 ("VD-F05-4", "T (+Q)", "T closes C06 wrapper; native vocabulary from producer", L["EVID"] + " source_absences"),
 ("VD-V31-C-2", "T", "T closes", "V11 §8.1 Authoring / Studies"),
 ("NAH §23.2", "T", "T closes", "V11 §16.1 05_ACC row, §17.1"),
 ("NAH §23.3", "T", "T closes", "V11 §17.1"),
 ("NAH §23.4", "T (+Q)", "T closes; admission assertions need Q producer", "V11 §17.2"),
 ("NAH §23.5", "T (+P)", "T closes with test bridge; real provider at milestone B", "V11 §15.5"),
 ("NAH §23.6", "T", "T closes", "V11 §17.7"),
 ("NAH §23.7", "T (+Q)", "T runs T085…T100; new infra grants and final acceptance Bobby", "V11 §17.4, §2.1"),
]

# ---- 4b. decision register (49 rows) ---------------------------------------
# id | group | new owner | status proposal | basis
DEC = [
 ("VD-V43-X-1", "a", "Q", "Bobby decides", "V11 §16.3 Portal token"),
 ("VD-V50-P3-1", "a", "Q", "Bobby decides", "V11 §16.3 token value"),
 ("VD-V50-P3-2", "a", "Q", "Bobby decides", "V11 §16.3; " + HO + " §3 reading rule"),
 ("VD-V50-P3-3", "a", "Q", "Bobby decides [per brief; see §8 question 4]", "V11 §16.3"),
 ("VD-E2 (= VD-W5)", "a", "T", "T closes: match shell h1", "V11 §16.3 presentation, §4.2 no shell refactor"),
 ("VD-E5", "a", "T", "T closes: one tone per enum value", "V11 §16.3; T owns the activity enum"),
 ("VD-V31-X-1", "a", "T", "T closes", "V11 §16.3"),
 ("E2-4", "a", "T", "T closes", "V11 §16.3"),
 ("VD-V40-X-2", "a", "T", "V11 answers: §16.3 presentation-only, T closes", "V11 §16.3"),
 ("VD-V40-X-3", "a", "T", "V11 answers: 00 ladder is a fixture view, not shipped", "V11 §6.5; " + BE + " §4.11 VD-V50-00-3"),
 ("VD-V50-X-11", "b", "T (+Q)", "V11 answers: §16.3 cold entry REQUIRED_BY_V11; descriptor patch request to Bobby if protected", L["DESC_RR"]),
 ("VD-F00-1", "b", "T", "T closes", "V11 §16.3"),
 ("VD-F00-2", "b", "T", "T closes", "V11 §16.3"),
 ("VD-F03-4", "b", "T", "T closes via resolver", "V11 §7.3"),
 ("VD-F04-1", "b", "T (+Q)", "T closes: New Run pre-bound by navigation context; Q if New Run must accept return_context_ref", "V11 §4.2, §7.3"),
 ("VD-F04-3", "b", "T", "T closes: bind from the register receipt", L["REG"]),
 ("VD-F04-4", "b", "Q (+T)", "Bobby decides: Run Progress handoff is inside a protected screen", "V11 §4.2 last paragraph"),
 ("VD-F05-2", "b", "T", "T closes", "V11 §16.3"),
 ("VD-F05-3", "b", "T", "T closes: one resolver target execute_replay", L["REPLAY"]),
 ("OD-1", "c", "T (+Q)", "V11 answers: Portal session; new delegation is Bobby", "V11 §13.1"),
 ("OD-2", "c", "Q", "Bobby decides", "V11 §4.3, §16.3"),
 ("OD-3", "c", "Q", "Bobby decides", "V11 §16.3 engine semantics"),
 ("OD-4", "c", "T", "V11 answers: server-side preview in AI Native namespace", "V11 §6.4, §6.5, §8.1 Market context / Preview"),
 ("OD-5", "c", "T (+Q)", "T closes E1 read scope from the catalog with ACL; execution scope stays Bobby admission", "V11 §11.1 Dataset row; " + L["DS"]),
 ("OD-6", "c", "T", "V11 answers: T owns FE and domain BE; P bridge; Q upstream", "V11 §2.1"),
 ("VD-V32-X-1", "c", "T", "V11 answers: open another context, never retarget", "V11 §7.2 Branch, §7.3"),
 ("VD-V31-06-1", "c", "T", "T closes", "V11 §12.11 [SUY RA]"),
 ("VD-V40-06-3", "c", "T", "T closes", "V11 §7.1; T owns the activity enum"),
 ("VD-V42-X-2", "c", "T", "T closes: keep both counts, label tool round vs business tool call", "V11 §14.9"),
 ("VD-V42-02-1", "c", "T", "T closes: real data at ANX-03, no synthetic metric shipped", "V11 §6.5"),
 ("VD-V44-02-1", "c", "T", "T closes: example tweak is demo-only", "V11 §6.5"),
 ("VD-V43-X-2", "d", "T", "T closes", "V11 §16.3"),
 ("VD-V43-X-3", "d", "T (+Q)", "T closes pane headings; shell h1 stays Bobby", "V11 §4.2"),
 ("VD-E6", "d", "T", "T closes", "V11 §16.3"),
 ("VD-V50-P3-4", "d", "T", "T closes (already accepted for FE)", BE + " §4.11"),
 ("VD-V31-04-2 / VD-V31-05-3", "e", "T", "T closes", "V11 §16.3"),
 ("E2-2 / VD-E7", "e", "T", "T closes: 00 backlog is a fixture view", "V11 §6.5"),
 ("E2-3", "e", "T", "T closes", "V11 §6.5"),
 ("E2-5", "e", "T", "T closes", "V11 §16.3"),
 ("E2-6", "e", "T", "T closes", "V11 §16.3"),
 ("VD-C8 / VD-E4", "e", "T", "T closes: links via resolver, no release-v1.1 href", "V11 §6.5"),
 ("VD-F02-2 (rest)", "e", "T", "T closes: handlers are implementation work", "V11 §6.4"),
 ("VD-F03-1", "e", "T", "T closes from native gate result", L["PARSE"]),
 ("VD-F03-2", "e", "T", "T closes from a real parse", L["PARSE"]),
 ("VD-F05-5", "e", "T", "T closes", "V11 §16.3"),
 ("VD-F06-3 (rest)", "e", "T", "T closes: cold entry REQUIRED_BY_V11", "V11 §16.3"),
 ("VD-F06-4", "e", "T", "T closes", "V11 §8.1 Session row"),
 ("VD-V33-X-2 (rest)", "e", "T", "T closes", "V11 §16.3"),
 ("VD-A4", "e", "T", "T closes: history check only", HO + " §3 (e)"),
]

# ---- 5. REQUIRED_BY_V11 flows ---------------------------------------------
FLOWS = [
 ("Cold entry", "V11 §16.3, §6.1, §7",
  "VD-V50-X-11, VD-V50-05-6, VD-V50-PW-2 (" + BE + " §3, §4.11); " + PW + " §8.5; item 27 and C; ABSENT views 03-A03, 04 inline picker, VD-V50-05-7, VD-F06-3 rest; " + AC + " §7.1 cold entry on 4 of 7",
  "AVAILABLE focus with in-screen picker on 00–06, requires_run evaluated per action", "descriptor patch if protected (" + L["DESC_RR"] + "); sibling BR-09", "ANX-01"),
 ("No-alpha E1 analysis", "V11 §16.3, §6.1, §7 Quan sát E1",
  "OD-5, VD-V50-01-1, VD-V50-02-2, VD-V50-02-7, VD-V42-02-1; items 9, 14, 15, 21; AN-BE-01 E1 extension, AN-BE-06; VS-A (" + AC + " §3.1)",
  "analysis jobs, market context, analysis receipt, no run created", "loader extension if needed (BR-05); shared admission item 26", "ANX-03"),
 ("Source-only next version", "V11 §16.3, §7 Next version",
  "VD-V50-X-11 ai-native-next, VD-V50-06-5, VD-F06-3 rest, VD-V31-06-1; " + PW + " §8.5 row ai-native-next",
  "child draft from a parent source without evidence; evidence-bound actions keep their own requirement", "descriptor flag only", "ANX-07"),
 ("Focus chat with composer", "V11 §16.3, §6.1",
  "VD-V50-X-5, VD-V50-01-5 merged, CL-09 (" + HO + " §5 ANX-01); " + AC + " §7 UX row",
  "Expand / focus conversation with composer and context chips on 01–06", "none", "ANX-01"),
 ("Direct-to-verify after Register", "V11 §16.3, §7 Next version",
  "VD-V50-06-1, VD-V50-X-9, VD-F04-3, VD-F04-1; item 20, item 24; " + HO + " §5 ANX-07 Frontend line",
  "after Register DRAFT, open 04 bound to the new version from the register receipt " + L["REG"], "source read G1 for editor views (item 24)", "ANX-07"),
]


def esc(s):
    return s.replace("|", "\\|")


def table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    for r in rows:
        out.append("| " + " | ".join(esc(str(c)) for c in r) + " |")
    return "\n".join(out)


def prim(owner):
    return owner.strip()[0]


md = []
md.append("# OWNERSHIP_AND_GAPS · AI Native Loop backlog remap, NA-03")
md.append("")
md.append("status: PROPOSED · PENDING_BOBBY_BASELINE · 2026-10-19 · package B of the ANX-00 pre-baseline work. Nothing here was tested against a runtime; every SNAP locator points at `origin/docs/research-loop-plan` commit `d3d99f26`, which is not yet the approved baseline; see V11 §3.1 and sibling INTEGRATION_GAPS BR-00.")
md.append("")
md.append("Rule, per V11 §5 NA-03 and §16.1: every open item of the P4 pack is re-assigned one by one. No owner name was replaced by search. Owner letters: `T` thanhvuong, `P` Bobby provider bridge, `Q` Bobby QuantBT / Execution / platform; `X (+Y)` means X leads and Y supplies a dependency. Categories follow V11 §15.4. Statuses `EXISTING_CONFIRMED` etc. follow V11 §11.1 and stay candidates until the ANX-00 inventory at the real baseline.")
md.append("")
md.append("Sources: V11 §1.3, §2.1, §4.3, §8.1, §11.1, §13.1, §15.1, §15.4, §16.1, §16.3, §21; " + BE + " §1, §3, §4.11, §5, §6, §7; " + HO + " §3, §4, §5, §7, §9; " + AC + " §1.3, §7, §8.2.")
md.append("")
md.append("## 1. Reading notes")
md.append("")
md.append("- " + BE + " §1 v4.0 notes list four `AN-BE-NEW (codex to number)` items, not three. Three have a §16.4 group and get `AN-BE-11…13 [ĐỀ XUẤT]`. The tools envelope has no group; it is shown as `AN-BE-14 [ĐỀ XUẤT]` or an AN-BE-09 sub-item, for Bobby or T to pick.")
md.append("- The 34 backend items are numbered across two sections: items 1–16 in " + BE + " §5, items 17–34 in " + BE + " §7. Rows A–C cover the unnumbered §5 blocks.")
md.append("- SNAP differs from the pack in three places: run cancel exists at " + L["CANCEL"] + "; the alpha list takes `workspace_id` at " + L["ALPHAS"] + "; the journey descriptor is revision 3 at " + L["DESC"] + " while " + PW + " §6 recorded revision 5 on the deployed portal. The pack endpoints `catalog-v2`, `symbols`, `bar-metadata`, `version-options`, `setup-options`, `window-suggestions` were not found in SNAP.")
md.append("")
md.append("## 2. AN-BE-01…10 and the AN-BE-NEW items")
md.append("")
md.append(table(["id", "pack summary", "new owner", "category", "ANX phase", "what T builds", "what stays with Bobby and why"], ANBE))
md.append("")
md.append("## 3. Backend request items 1–34 and the §5 blocks")
md.append("")
md.append(table(["item", "summary", "owner", "category", "ANX phase", "note"], ITEMS))
md.append("")
md.append("## 4. Codex index and decision register")
md.append("")
md.append("### 4a. " + HO + " §4 codex index, 49 rows")
md.append("")
md.append(table(["id", "group", "new owner", "status proposal", "basis"], [(r[0], "codex index", r[1], r[2], r[3]) for r in CODEX]))
md.append("")
md.append("### 4b. " + HO + " §3 decision register, 49 rows")
md.append("")
md.append(table(["id", "group", "new owner", "status proposal", "basis"], DEC))
md.append("")
md.append("## 5. Product flows V11 §16.3 marks as required")
md.append("")
md.append("Each flow is `REQUIRED_BY_V11`. A pack row that gated it as an owner question is closed by V11; the remaining work is T implementation, plus a Bobby patch only where the file is protected.")
md.append("")
md.append(table(["flow", "mark", "V11 locator", "pack rows that gated it", "what T implements", "Bobby part", "ANX"], [(f[0], "REQUIRED_BY_V11", f[1], f[2], f[3], f[4], f[5]) for f in FLOWS]))
md.append("")

# ---- 6. counts ------------------------------------------------------------
def count(rows, oi, ci=None):
    o = collections.Counter(prim(r[oi]) for r in rows)
    c = collections.Counter(r[ci] for r in rows) if ci is not None else None
    return o, c

md.append("## 6. Summary counts")
md.append("")
md.append("Counts use the leading owner letter. `T (+Q)` counts as T.")
md.append("")
rows6 = []
for name, rows, oi, ci in [("AN-BE table §2", ANBE, 2, 3), ("Items §3", ITEMS, 2, 3)]:
    o, c = count(rows, oi, ci)
    rows6.append((name, len(rows), o.get("T", 0), o.get("P", 0), o.get("Q", 0),
                  c.get("T_IN_SCOPE", 0), c.get("P_CONTRACT_DEPENDENCY", 0), c.get("Q_UPSTREAM_REQUEST", 0), c.get("OPTIONAL_DISABLED", 0), sum(v for k, v in o.items() if k not in "TPQ")))
for name, rows, oi in [("Codex index §4a", CODEX, 1), ("Decision register §4b", DEC, 2)]:
    o, _ = count(rows, oi)
    rows6.append((name, len(rows), o.get("T", 0), o.get("P", 0), o.get("Q", 0), "n/a", "n/a", "n/a", "n/a", sum(v for k, v in o.items() if k not in "TPQ")))
md.append(table(["table", "rows", "T", "P", "Q", "T_IN_SCOPE", "P_CONTRACT_DEPENDENCY", "Q_UPSTREAM_REQUEST", "OPTIONAL_DISABLED", "owner per §2"], rows6))
md.append("")
st = collections.Counter()
for r in DEC:
    s = r[3]
    st["V11 answers" if s.startswith("V11 answers") else ("Bobby decides" if s.startswith("Bobby decides") else "T closes")] += 1
stc = collections.Counter()
for r in CODEX:
    s = r[2]
    stc["Bobby decides" if s.startswith("Bobby decides") else ("V11 answers" if s.startswith("V11 answers") else ("per §2" if s.startswith("per") else "T closes"))] += 1
md.append(table(["status proposal", "decision register §4b", "codex index §4a"],
                [(k, st.get(k, 0), stc.get(k, 0)) for k in ["T closes", "Bobby decides", "V11 answers", "per §2"]]))
md.append("")
md.append("No item uses `P_CONTRACT_DEPENDENCY` as its primary category: every provider need sits inside a T item as `(+P)`; the bridge contract itself is tracked as sibling BR-03 and V11 §9.7. Rows with `(+P)`: " + str(sum(1 for r in ANBE + ITEMS if "+P" in r[2]) + sum(1 for r in CODEX if "+P" in r[1])) + "; rows with `(+Q)`: " + str(sum(1 for r in ANBE + ITEMS if "+Q" in r[2]) + sum(1 for r in CODEX if "+Q" in r[1]) + sum(1 for r in DEC if "+Q" in r[2])) + ".")
md.append("")
md.append("## 7. Gap rows this remap opens for Bobby")
md.append("")
md.append(table(["proposed gap", "item", "why Q", "safe behaviour until resolved"], [
 ("G1 authorized source read [ĐỀ XUẤT], no BR id yet", "24", "registry / import authority, V11 §4.3", "Source tab and preview typed NOT_AVAILABLE for registered source; drafts still editable"),
 ("G2 command lookup", "25", "run admission, V11 §4.3; sibling BR-06", "no blind retry; OUTCOME_UNKNOWN typed"),
 ("G3 shared admission [ĐỀ XUẤT], no BR id yet", "26", "shared governor, V11 §2.1", "AI-side caps only; dispatch DEPENDENCY_REQUIRED when shared state unknown"),
 ("Journey descriptor patch", "C, VD-V50-X-11", "descriptor in control-api research, V11 §4.2 / §16.3; sibling BR-09", "cold entry through AI Native routes"),
 ("Run Progress handoff to 05", "VD-F04-4", "protected QuantBT screen, V11 §4.2", "05 reachable from AI Native resolver"),
 ("Native semver reasons", "VD-V50-03-6", "import register semantics", "placeholder reason kept typed"),
]))
md.append("")
md.append("## 8. Open questions for Bobby")
md.append("")
for i, q in enumerate([
 "Which full SHA is the baseline, given that SNAP `d3d99f26` is not on the ancestry of `dev`, sibling BR-00? Every locator above must be re-checked there.",
 "Is the journey descriptor file an additive-wiring path for T in SCOPE_MANIFEST, or does Bobby patch `requires_run` himself? See VD-V50-X-11 and item C.",
 "Does a re-POST of `POST /api/v1/research/runs` with the same `client_intent_id` count as the reconcile lookup, or is a read-by-intent operation needed? See item 25.",
 "VD-V50-P3-2 picks between two existing tokens and VD-V50-P3-3 is an overflow rule: may T close them as presentation-only under V11 §16.3, or do they stay with Bobby as drawn here?",
 "Tools envelope: new id AN-BE-14 or a sub-item of AN-BE-09?",
 "Is non-admin run cancel wanted for AI Native users, given the SNAP cancel is ADMIN-only? See row A.",
 "Will G1 source read and G3 shared admission get BR ids in INTEGRATION_GAPS, or are they already covered upstream?",
], 1):
    md.append(str(i) + ". " + q)
md.append("")
open(OUT, "w").write("\n".join(md) + "\n")
print("rows", len(ANBE), len(ITEMS), len(CODEX), len(DEC), len(FLOWS))
