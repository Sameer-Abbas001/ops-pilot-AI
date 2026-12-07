import logging
import os
import sys

from settings import settings

stream_handler = logging.StreamHandler(sys.stdout)
stream_handler.setFormatter(
    logging.Formatter("%(asctime)s [%(levelname)s]: %(message)s")
)

handlers: list[logging.Handler] = [stream_handler]
if settings.LOG_TO_FILE and not settings.STATELESS_CHAT:
    log_dir = settings.LOG_DIR or "logs"
    os.makedirs(log_dir, exist_ok=True)
    handlers.append(logging.FileHandler(os.path.join(log_dir, "app.log"), encoding="utf-8"))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s]: %(message)s",
    handlers=handlers,
)

logger = logging.getLogger(__name__)