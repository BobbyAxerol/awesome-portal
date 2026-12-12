from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from portal_api.adapters.market_data import (
    HistoricalMarketDataProvider,
    ManifestMarketDataProvider,
    MarketDataProvider,
    ObservedVnCompositeProvider,
    UnavailableHistoricalMarketDataProvider,
    VnStockDailyObservedProvider,
    load_vn_stock_daily_qualification_runtime,
)
from portal_api.adapters.planning_summary import (
    PlanningSummaryAdapter,
    PlanningSummaryHTTPClient,
    PlanningSummaryRoutes,
    PlanningSummarySettings,
)
from portal_api.adapters.quantbt_summary import (
    CurrentRunSummaryReader,
    HistoricalCapabilityReader,
    QuantBTSummaryAdapter,
    QuantBTSummaryRoutes,
)
from portal_api.adapters.quantbt import QuantBTGateway
from portal_api.api.routes import router
from portal_api.api.ingress import IngressContextMiddleware, ingress_request_id
from portal_api.api.routes_portal import router as router_portal
from portal_api.api.routes_alphas import router as router_alphas
from portal_api.api.routes_data import router as router_data
from portal_api.api.routes_research_internal import router as router_research_internal
from portal_api.api.routes_runs import router as router_runs
from portal_api.domain.errors import PortalDomainError
from portal_api.repositories import ArtifactRepository
from portal_api.repositories.portal_links import PortalLinksRepository
from portal_api.repositories.portal_registry import PortalRegistryRepository
from portal_api.services import PreflightService
from portal_api.services.alpha_import import AlphaImportService
from portal_api.services.alpha_registry import AlphaRegistry
from portal_api.services.data_catalog import DataCatalogService, SnapshotStore
from portal_api.services.engine_capabilities import EngineCapabilityService
from portal_api.services.portal_links import PortalLinksService
from portal_api.services.portal_registry import PortalRegistryService
from portal_api.services.research_engine_catalog import ResearchEngineCatalogService
from portal_api.services.research_preflight_snapshot import ResearchPreflightSnapshotService
from portal_api.services.job_broker import JobBroker, NatsJetStreamBroker
from portal_api.services.portal_overview import (
    PortalSummaryContractError,
    PortalSummaryService,
    PortalSummarySettings,
)
from portal_api.services.run_service import RunManager
from portal_api.strategies import StrategyRegistry


def _default_provider() -> MarketDataProvider:
    manifest = os.getenv("PORTAL_DATASET_MANIFEST")
    if manifest:
        return ManifestMarketDataProvider(Path(manifest))
    mode = os.getenv("PORTAL_HISTORICAL_DATA_MODE", "disabled").strip().lower()
    if mode not in {"disabled", "optional", "required"}:
        raise RuntimeError(
            "PORTAL_HISTORICAL_DATA_MODE must be disabled, optional or required"
        )
    if mode == "disabled":
        return UnavailableHistoricalMarketDataProvider(
            "historical backtest/research data is disabled in this environment"
        )
    try:
        primary = HistoricalMarketDataProvider(
            engine=os.getenv("PORTAL_CRYPTO_RESAMPLE_ENGINE", "duckdb"),
        )
        from portal_api.domain.research_vn_observed_fixed_profile import vn_observed_fixed_enabled
        if not vn_observed_fixed_enabled():
            return primary
        # A flag alone never grants VN availability. Read one already sealed
        # revision through the bounded index store and exact installed source.
        from portal_api.services.enrich_dataset_catalog import DatasetIndexStore
        try:
            revision, document, reason = DatasetIndexStore().read(primary._runtime.manifest_digest)
            if document is None or revision is None:
                primary.vn_qualification_reason = reason or "HMD_METADATA_INDEX_NOT_BUILT"
                return primary
            observed = VnStockDailyObservedProvider(index_document=document, index_revision=revision,
                runtime=load_vn_stock_daily_qualification_runtime(primary._runtime.storage_root))
            return ObservedVnCompositeProvider(primary, observed)
        except (OSError, ValueError):
            # VN refusal must not take away the already qualified crypto lane.
            primary.vn_qualification_reason = "VN_OBSERVED_SOURCE_INDEX_NOT_QUALIFIED"
            return primary
    except Exception as exc:
        if mode == "required":
            raise RuntimeError(
                f"required historical market-data capability failed: {exc}"
            ) from exc
        return UnavailableHistoricalMarketDataProvider(str(exc))


def _default_registry_root() -> Path:
    configured = os.getenv("PORTAL_REGISTRY_ROOT")
    if configured:
        return Path(configured)
    module_path = Path(__file__).resolve()
    candidates = (
        module_path.parents[3] / "registry",
        module_path.parents[2] / "registry",
    )
    return next(
        (candidate for candidate in candidates if (candidate / "registry.json").is_file()),
        candidates[0],
    )


def create_app(
    *,
    market_data_provider: MarketDataProvider | None = None,
    strategy_registry: StrategyRegistry | None = None,
    quantbt_gateway: QuantBTGateway | None = None,
    artifact_repository: ArtifactRepository | None = None,
    portal_registry_repository: PortalRegistryRepository | None = None,
    research_run_publisher: JobBroker | None = None,
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI):
        try:
            if application.state.research_run_publisher_connect_on_start:
                await application.state.research_run_publisher.connect()
            yield
        finally:
            try:
                await application.state.portal_summary_service.aclose()
            finally:
                try:
                    application.state.run_manager.shutdown()
                finally:
                    if application.state.research_run_publisher_owned:
                        await application.state.research_run_publisher.close()

    app = FastAPI(
        title="QuantBT Backtest Portal API",
        version="0.1.0",
        docs_url="/api/docs",
        redoc_url=None,
        lifespan=lifespan,
    )
    app.state.market_data_provider = market_data_provider or _default_provider()
    if (
        market_data_provider is None
        and os.getenv("PORTAL_HISTORICAL_DATA_MODE", "disabled").strip().lower() == "required"
        and os.getenv("PORTAL_HMD_INDEX_AUTO_SYNC", "1").strip() != "0"
    ):
        import logging
        import threading
        from portal_api.services.enrich_dataset_catalog import DatasetIndexStore, sync_existing_index_if_drifted

        sync_store = DatasetIndexStore()
        if (sync_store.root / "current").exists():
            def _auto_sync_index() -> None:
                try:
                    sync_existing_index_if_drifted(app.state.market_data_provider, sync_store)
                except Exception:
                    logging.getLogger(__name__).exception("HMD metadata index background auto-sync failed")

            threading.Thread(target=_auto_sync_index, name="hmd-index-auto-sync", daemon=True).start()
    app.state.strategy_registry = strategy_registry or StrategyRegistry()
    app.state.quantbt_gateway = quantbt_gateway or QuantBTGateway()
    app.state.artifact_repository = artifact_repository or ArtifactRepository(
        Path(os.getenv("PORTAL_ARTIFACT_ROOT", "artifacts/runs"))
    )
    registry_repository = (
        portal_registry_repository
        or PortalRegistryRepository(_default_registry_root())
    )
    app.state.portal_registry_service = PortalRegistryService(registry_repository)
    app.state.portal_links_service = PortalLinksService(
        PortalLinksRepository(registry_repository.registry_root),
        app.state.portal_registry_service.document,
    )
    quantbt_summary_routes = QuantBTSummaryRoutes.from_registry(
        app.state.portal_registry_service.document
    )
    planning_summary_routes = PlanningSummaryRoutes.from_registry(
        app.state.portal_registry_service.document
    )
    planning_summary_settings = PlanningSummarySettings.from_environment()
    planning_summary_reader = (
        PlanningSummaryHTTPClient(planning_summary_settings)
        if planning_summary_settings.mode == "api"
        else None
    )
    app.state.engine_capabilities = EngineCapabilityService(
        registry_repository.registry_root
    )
    app.state.research_engine_catalog = ResearchEngineCatalogService(
        registry_repository.registry_root, market_data_provider=app.state.market_data_provider
    )
    app.state.data_catalog = DataCatalogService(registry_repository.registry_root)
    app.state.alpha_registry = AlphaRegistry(registry_repository.registry_root)
    app.state.alpha_import_service = AlphaImportService(
        registry_repository.registry_root,
        Path(os.getenv("PORTAL_ALPHA_IMPORT_ROOT", "artifacts/alpha-imports")),
        Path(os.getenv("PORTAL_ALPHA_ARTIFACT_ROOT", "artifacts/alpha-inbox")),
    )
    app.state.snapshot_store = SnapshotStore(
        Path(os.getenv("PORTAL_SNAPSHOT_ROOT", str(Path(os.getenv("PORTAL_ARTIFACT_ROOT", "artifacts/runs")) / "snapshots")))
    )
    # P10 is opt-in at both Control API and Portal deployment boundaries. The
    # intake route does not open a broker connection while dark, which lets a
    # Research-read deployment remain independent of NATS availability.
    producer_enabled = os.getenv("PORTAL_FEATURE_RESEARCH_RUN_PRODUCER", "false").strip().lower() == "true"
    app.state.research_run_publisher_owned = False
    app.state.research_run_publisher_connect_on_start = False
    app.state.research_run_publisher = research_run_publisher
    if producer_enabled and research_run_publisher is None:
        servers = [
            item.strip()
            for item in os.getenv("NATS_URL", "nats://portal-nats:4222").split(",")
            if item.strip()
        ]
        app.state.research_run_publisher = NatsJetStreamBroker(
            servers,
            # The API only publishes a P10 request.  A durable consumer is
            # owned by durable_worker_main, not by every Portal API replica.
            consumer=None,
        )
        app.state.research_run_publisher_owned = True
        app.state.research_run_publisher_connect_on_start = True
    # P08 is a private, metadata-only source snapshot authority.  It is not a
    # worker, browser route, direct engine caller, or activation flag: Control
    # API remains the public BFF and owns preflight token/manifest custody.
    app.state.research_preflight_snapshot_service = ResearchPreflightSnapshotService(
        provider=app.state.market_data_provider,
        snapshots=app.state.snapshot_store,
        engine_catalog=app.state.research_engine_catalog,
        gateway=app.state.quantbt_gateway,
    )
    app.state.preflight_service = PreflightService(
        app.state.market_data_provider,
        app.state.strategy_registry,
        quantbt_gateway=app.state.quantbt_gateway,
        capabilities=app.state.engine_capabilities,
    )
    app.state.run_manager = RunManager(artifacts=app.state.artifact_repository)
    app.state.quantbt_summary_adapter = QuantBTSummaryAdapter(
        run_reader=CurrentRunSummaryReader(app.state.run_manager),
        historical_reader=HistoricalCapabilityReader(app.state.market_data_provider),
        routes=quantbt_summary_routes,
    )
    app.state.planning_summary_adapter = PlanningSummaryAdapter(
        mode=planning_summary_settings.mode,
        reader=planning_summary_reader,
        routes=planning_summary_routes,
    )
    app.state.portal_summary_service = PortalSummaryService(
        registry_service=app.state.portal_registry_service,
        adapters=(
            app.state.quantbt_summary_adapter,
            app.state.planning_summary_adapter,
        ),
        settings=PortalSummarySettings.from_environment(),
    )

    @app.exception_handler(PortalDomainError)
    async def domain_error_handler(request: Request, exc: PortalDomainError) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={
                "error": {"code": exc.code, "message": str(exc)},
                "request_id": ingress_request_id(request),
            },
        )

    @app.exception_handler(PortalSummaryContractError)
    async def summary_contract_error_handler(
        request: Request, exc: PortalSummaryContractError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=500,
            content={
                "error": {"code": exc.code, "message": str(exc)},
                "request_id": ingress_request_id(request),
            },
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_error_handler(
        request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "detail": exc.detail,
                "request_id": ingress_request_id(request),
            },
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        from fastapi.encoders import jsonable_encoder

        return JSONResponse(
            status_code=422,
            content={
                "detail": jsonable_encoder(exc.errors()),
                "request_id": ingress_request_id(request),
            },
        )

    app.add_middleware(IngressContextMiddleware)
    app.include_router(router)
    app.include_router(router_portal)
    app.include_router(router_runs)
    app.include_router(router_data)
    app.include_router(router_alphas)
    # P07's AST adapter is service-private: Control API signs every request
    # and owns persisted source bytes/receipts.  It is deliberately not a
    # public facade endpoint and cannot be reached through browser routes.
    app.include_router(router_research_internal)
    return app


app = create_app()
