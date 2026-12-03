"""DOMjudge 滾榜器後端。

- 讀取 .env 中的 DomJudge 網址 / 競賽外部 ID / 帳號密碼
- 下載 event-feed (stream=false) 存成 data/event-feed.ndjson
- 提供前端 API：feed、設定檔、隊伍 logo 代理

用法：
    python server.py              啟動網頁伺服器
    python server.py --download   只下載 event-feed 後結束
"""
from __future__ import annotations

import json
import os
import re
import sys
import threading
from pathlib import Path
from urllib.parse import quote

import requests
from dotenv import load_dotenv
from flask import Flask, Response, abort, jsonify, request, send_file, send_from_directory

BASE = Path(__file__).resolve().parent
load_dotenv(BASE / ".env")

DATA = BASE / "data"
FEED = DATA / "event-feed.ndjson"
CONFIG = DATA / "config.json"
LOGOS = DATA / "logos"
DATA.mkdir(exist_ok=True)

DJ_URL = os.getenv("DOMJUDGE_URL", "").strip().rstrip("/")
if DJ_URL.endswith("/api/v4"):
    DJ_URL = DJ_URL[:-7]
elif DJ_URL.endswith("/api"):
    DJ_URL = DJ_URL[:-4]
CID = os.getenv("CONTEST_ID", "").strip()
USER = os.getenv("DOMJUDGE_USER", "")
PASSWORD = os.getenv("DOMJUDGE_PASSWORD", "")
VERIFY = os.getenv("DOMJUDGE_VERIFY_SSL", "true").strip().lower() not in ("0", "false", "no", "off")
HOST = os.getenv("HOST", "127.0.0.1")
PORT = int(os.getenv("PORT", "8000"))

if not VERIFY:
    import urllib3

    urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

app = Flask(__name__, static_folder=None)
_download_lock = threading.Lock()


def contest_api(path: str) -> str:
    return f"{DJ_URL}/api/v4/contests/{quote(CID, safe='')}/{path}"


def _auth():
    return (USER, PASSWORD) if USER else None


def feed_status() -> dict:
    status = {
        "url": DJ_URL,
        "contestId": CID,
        "hasFeed": FEED.exists(),
        "configured": bool(DJ_URL and CID)
    }
    if FEED.exists():
        file_stat = FEED.stat()
        status.update(feedSize=file_stat.st_size, feedMtime=file_stat.st_mtime)
    return status


def download_feed() -> dict:
    """下載 event-feed，成功回傳狀態，失敗丟出 RuntimeError。"""
    if not (DJ_URL and CID):
        raise RuntimeError("請先在 .env 設定 DOMJUDGE_URL 與 CONTEST_ID")
    with _download_lock:
        tmp = FEED.with_suffix(".tmp")
        try:
            with requests.get(
                contest_api("event-feed"),
                params={"stream": "false"},
                auth=_auth(),
                stream=True,
                timeout=(15, 600),
                verify=VERIFY,
            ) as r:
                if r.status_code != 200:
                    raise RuntimeError(f"DomJudge 回應 HTTP {r.status_code}：{r.text[:300]}")
                with open(tmp, "wb") as f:
                    for chunk in r.iter_content(1 << 16):
                        f.write(chunk)
        except requests.RequestException as e:
            tmp.unlink(missing_ok=True)
            raise RuntimeError(f"連線失敗：{e}") from e
        if tmp.stat().st_size == 0:
            tmp.unlink()
            raise RuntimeError("下載到的 event-feed 是空的，請確認帳號權限與競賽 ID")
        os.replace(tmp, FEED)
    return feed_status()


# ---------------------------------------------------------------- pages
@app.get("/")
def index():
    return send_from_directory(BASE / "static", "index.html")


@app.get("/settings")
def settings_page():
    return send_from_directory(BASE / "static", "settings.html")


@app.get("/static/<path:name>")
def static_files(name):
    resp = send_from_directory(BASE / "static", name)
    resp.headers["Cache-Control"] = "no-cache"
    return resp


# ---------------------------------------------------------------- api
@app.get("/api/status")
def api_status():
    return jsonify(feed_status())


@app.post("/api/download")
def api_download():
    try:
        return jsonify(download_feed())
    except RuntimeError as e:
        return jsonify(error=str(e)), 502


@app.get("/api/feed")
def api_feed():
    if not FEED.exists():
        return jsonify(error="尚未下載 event-feed"), 404
    return send_file(FEED, mimetype="application/x-ndjson", max_age=0)


@app.post("/api/upload")
def api_upload():
    f = request.files.get("file")
    data = f.read() if f else request.get_data()
    first = next((ln for ln in data.splitlines() if ln.strip()), b"")
    try:
        json.loads(first)
    except ValueError:
        return jsonify(error="檔案不是合法的 ndjson"), 400
    FEED.write_bytes(data)
    return jsonify(feed_status())


@app.get("/api/config")
def api_get_config():
    if CONFIG.exists():
        try:
            return jsonify(json.loads(CONFIG.read_text(encoding="utf-8")))
        except ValueError:
            pass
    return jsonify({})


@app.put("/api/config")
def api_put_config():
    cfg = request.get_json(silent=True)
    if not isinstance(cfg, dict):
        return jsonify(error="設定格式錯誤"), 400
    CONFIG.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    return jsonify(ok=True)


_SAFE_ID = re.compile(r"^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$")


def _sniff(data: bytes) -> str:
    if data.startswith(b"\x89PNG"):
        return "image/png"
    if data.startswith(b"\xff\xd8"):
        return "image/jpeg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if b"<svg" in data[:1024]:
        return "image/svg+xml"
    return "application/octet-stream"


@app.get("/api/logo/<org_id>")
def api_logo(org_id):
    """代理並快取隊伍所屬單位 (organization) 的 logo。"""
    if not _SAFE_ID.match(org_id) or ".." in org_id:
        abort(404)
    LOGOS.mkdir(exist_ok=True)
    path, missing = LOGOS / f"{org_id}.img", LOGOS / f"{org_id}.missing"
    if not path.exists():
        if missing.exists() or not (DJ_URL and CID):
            abort(404)
        try:
            r = requests.get(
                contest_api(f"organizations/{quote(org_id, safe='')}/logo"),
                auth=_auth(), timeout=10, verify=VERIFY,
            )
        except requests.RequestException:
            abort(404)
        if r.status_code != 200 or not r.content:
            missing.touch()
            abort(404)
        path.write_bytes(r.content)
    data = path.read_bytes()
    return Response(data, mimetype=_sniff(data), headers={"Cache-Control": "max-age=86400"})


@app.post("/api/logo-cache/clear")
def api_logo_clear():
    if LOGOS.exists():
        for p in LOGOS.iterdir():
            p.unlink()
    return jsonify(ok=True)


if __name__ == "__main__":
    if "--download" in sys.argv:
        try:
            st = download_feed()
            print(f"已下載 {st['feedSize']} bytes 至 {FEED}")
        except RuntimeError as e:
            print(f"下載失敗：{e}", file=sys.stderr)
            sys.exit(1)
        sys.exit(0)
    print(f"DomJudge: {DJ_URL or '(未設定)'}  contest: {CID or '(未設定)'}")
    print(f"滾榜畫面: http://{HOST}:{PORT}/   設定頁: http://{HOST}:{PORT}/settings")
    app.run(host=HOST, port=PORT, debug=False, threaded=True)
