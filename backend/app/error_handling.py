import logging
import uuid

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# Uvicorn's own logger, so the traceback lands in the host's log with everything else.
logger = logging.getLogger("uvicorn.error")


class UnexpectedErrorMiddleware:
    """Turn a crash into a general 500 whose reference matches the logged traceback.

    It must sit inside CORSMiddleware. Starlette's own `Exception` handler runs outside it, so
    its reply has no CORS header and browsers report it as a failed connection.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        response_started = False

        async def track_start(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, receive, track_start)
        except Exception:
            if response_started:
                raise
            reference = uuid.uuid4().hex[:8].upper()
            logger.exception(
                "Unexpected error, reference %s: %s %s", reference, scope["method"], scope["path"]
            )
            response = JSONResponse(
                status_code=500,
                content={
                    "type": "about:blank",
                    "title": "Internal server error",
                    "status": 500,
                    "detail": f"Something went wrong on our side. Reference: {reference}",
                    "reference": reference,
                },
            )
            await response(scope, receive, send)
