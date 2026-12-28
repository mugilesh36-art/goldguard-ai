import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


class Config:
    SECRET_KEY = os.environ.get("SECRET_KEY", "goldguard-ai-demo-secret-key-2026")
    DB_BACKEND = os.environ.get("DB_BACKEND", "sqlite").lower()  # 'mysql' or 'sqlite'

    # MySQL configuration (used when DB_BACKEND == 'mysql')
    MYSQL_HOST = os.environ.get("MYSQL_HOST", "127.0.0.1")
    MYSQL_PORT = int(os.environ.get("MYSQL_PORT", "3306"))
    MYSQL_USER = os.environ.get("MYSQL_USER", "root")
    MYSQL_PASSWORD = os.environ.get("MYSQL_PASSWORD", "")
    MYSQL_DATABASE = os.environ.get("MYSQL_DATABASE", "goldguard_ai")

    # SQLite demo database path (used when DB_BACKEND == 'sqlite')
    SQLITE_PATH = os.environ.get(
        "SQLITE_PATH", str(BASE_DIR / "database" / "goldguard_demo.db")
    )

    UPLOAD_FOLDER = str(BASE_DIR / "static" / "uploads")
    MAX_CONTENT_LENGTH = 5 * 1024 * 1024  # 5 MB upload limit
    ALLOWED_EXTENSIONS = {"png", "jpg", "jpeg", "webp"}
