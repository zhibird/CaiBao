from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.types import Scope

from app.api.router import api_router
from app.core.config import get_settings
from app.db.session import init_db
from app.delivery_bundle import portable_notebook


class WebAssets(StaticFiles):
    """ES modules need a JavaScript MIME type regardless of OS associations."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        response = await super().get_response(path, scope)
        if response.status_code in (200, 206) and path.endswith((".mjs", ".js")):
            response.headers["content-type"] = "text/javascript; charset=utf-8"
        return response


class UTF8JSONResponse(JSONResponse):
    """Return JSON with explicit UTF-8 charset for Windows client compatibility."""

    media_type = "application/json; charset=utf-8"


_scheduler: object = None  # ProactiveScheduler | None


def _make_proactive_tick():
    """Create a tick function for the proactive scheduler."""
    from app.db.session import SessionLocal
    from app.services.mcp_manager import MCPManager
    from app.services.proactive_gateway import ProactiveGateway
    from app.services.proactive_service import ProactiveService

    def _tick():
        db = SessionLocal()
        try:
            mcp = MCPManager()
            gateway = ProactiveGateway(mcp)
            svc = ProactiveService(db, gateway)
            svc.run_tick()
        except Exception:
            pass
        finally:
            db.close()
    return _tick


@asynccontextmanager
async def lifespan(_: FastAPI):
    global _scheduler
    init_db()
    from app.api.deps import get_agent_run_runtime, shutdown_agent_run_runtime
    get_agent_run_runtime().start()

    settings = get_settings()
    if settings.proactive_scheduler_enabled:
        from app.services.proactive_scheduler import ProactiveScheduler
        _scheduler = ProactiveScheduler(
            _make_proactive_tick(),
            interval_seconds=settings.proactive_tick_interval_seconds,
        )
        _scheduler.start()

    try:
        yield
    finally:
        if _scheduler is not None:
            _scheduler.stop()
        shutdown_agent_run_runtime()


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description="CaiBao companion and agent runtime with durable task observation.",
        lifespan=lifespan,
        default_response_class=UTF8JSONResponse,
    )

    app.include_router(api_router, prefix=settings.api_prefix)

    web_dir = Path(__file__).resolve().parent / "web"
    app.mount("/web", WebAssets(directory=web_dir), name="web")

    @app.api_route("/", methods=["GET", "HEAD"], include_in_schema=False)
    def serve_frontend() -> FileResponse:
        # index.html 不缓存：静态资源靠 URL 里的 cache-buster 参数换新，
        # 但入口页本身被缓存会让旧表单（如运行模式选项）静默丢数据。
        return FileResponse(web_dir / "index.html", headers={"Cache-Control": "no-cache"})

    @app.api_route("/companion", methods=["GET", "HEAD"], include_in_schema=False)
    def serve_companion() -> FileResponse:
        return FileResponse(web_dir / "companion.html", headers={"Cache-Control": "no-cache"})

    @app.api_route("/delivery", methods=["GET", "HEAD"], include_in_schema=False)
    def serve_delivery() -> FileResponse:
        return FileResponse(web_dir / "delivery.html", headers={
            "Cache-Control": "no-cache",
            "Referrer-Policy": "no-referrer",
            "Content-Security-Policy": (
                "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
                "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
            ),
        })

    @app.api_route("/delivery/portable", methods=["GET", "HEAD"], include_in_schema=False)
    def download_notebook() -> Response:
        return Response(portable_notebook(), media_type="text/html", headers={
            "Content-Disposition": 'attachment; filename="CaiBao-Delivery.html"',
            "Cache-Control": "no-cache",
            "X-Content-Type-Options": "nosniff",
        })

    @app.get("/favicon.ico", include_in_schema=False)
    def serve_favicon() -> Response:
        favicon_path = web_dir / "favicon.ico"
        if favicon_path.exists():
            return FileResponse(favicon_path)
        return Response(status_code=204)

    return app


app = create_app()
