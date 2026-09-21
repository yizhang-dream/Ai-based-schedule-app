# UI 冒烟测试（真实浏览器 + 真实登录）
#
# 背景：旧版本假设无需登录直连 3000 端口、找早已退役的「历史记录」按钮，且末尾的
# passed 列表是写死的 [True, ...]——一份永远绿着的假报告。2026-09-15 重写。
#
# 现在的应用有 NextAuth 中间件：未登录访问页面 307 → /auth/signin。所以本测试：
#   1. 起本地 standalone（读 .env.local 注入环境，PORT=3100）
#   2. node test/mint-e2e-token.mjs 铸测试用户（写进 standalone 的 data/auth）
#   3. 用 NEXTAUTH_SECRET 铸一个合法会话 JWT，作为 next-auth.session-token cookie 带给浏览器
#      （middleware 的 getToken 只验签名；API 层 requireUser 查 users.json，铸币用户已在）
#   4. Playwright 真实断言：页面不被踢去登录页、月视图网格渲染、控制台零错误
#
# 前置：npm run build（需要 .next/standalone/）；python 侧已装 playwright + chromium。
# 用法：python test/test_ui.py          # 自行起停服务
#       python test/test_ui.py --keep   # 复用已在跑的 3100（自己起过服务时）
# NEXTAUTH_SECRET 只从 .env.local 读进内存，不打印、不落盘。

import os
import re
import socket
import subprocess
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = "http://127.0.0.1:3100"
SECRET_NAME = "NEXTAUTH_SECRET"

passed, failed = [], []


def check(name, cond, detail=""):
    (passed if cond else failed).append(name)
    print(f"  {'PASS' if cond else 'FAIL'}: {name}" + (f" — {detail}" if detail and not cond else ""))


def load_env():
    env = dict(os.environ)
    p = os.path.join(ROOT, ".env.local")
    if not os.path.isfile(p):
        sys.exit("缺 .env.local（需要 NEXTAUTH_SECRET 等密钥）；本测试不提供模拟登录路径")
    for line in open(p, encoding="utf-8"):
        m = re.match(r"\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$", line)
        if m and not line.lstrip().startswith("#"):
            env[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    if not env.get(SECRET_NAME):
        sys.exit(f".env.local 里没有 {SECRET_NAME}，无法铸会话")
    return env


def wait_port(port, timeout=60):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=1):
                return True
        except OSError:
            time.sleep(0.5)
    return False


def mint_session_cookie(env):
    """用项目依赖里的 next-auth/jwt 铸会话 JWT——与 middleware 的 getToken 同一验证路径。"""
    code = (
        "import('next-auth/jwt').then(async (m) => {"
        "  const t = await m.encode({"
        "    token: { sub: 'e2e-test-user', name: 'E2E 测试', email: 'e2e@test.local' },"
        "    secret: process.env.S, maxAge: 86400,"
        "  });"
        "  console.log(t);"
        "})"
    )
    r = subprocess.run(
        [os.environ.get("NODE", "node"), "-e", code],
        capture_output=True, text=True, cwd=ROOT, env={**env, "S": env[SECRET_NAME]},
    )
    if r.returncode != 0:
        sys.exit(f"铸会话失败：{r.stderr[-400:]}")
    return r.stdout.strip().splitlines()[-1]


def main():
    standalone = os.path.join(ROOT, ".next", "standalone", "server.js")
    if not os.path.isfile(standalone):
        sys.exit("缺 .next/standalone/server.js —— 先 npm run build")

    env = load_env()
    proc = None
    if "--keep" in sys.argv:
        if not wait_port(3100, timeout=3):
            sys.exit("--keep 但 3100 没在监听")
    else:
        print("== 启动本地 standalone (3100) ==")
        proc = subprocess.Popen(
            [os.environ.get("NODE", "node"), standalone],
            cwd=os.path.join(ROOT, ".next", "standalone"),
            env={**env, "PORT": "3100", "HOSTNAME": "127.0.0.1"},
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        if not wait_port(3100):
            proc.kill()
            sys.exit("standalone 60s 内没起来")

    try:
        print("== 铸币（测试用户 + 会话 cookie）==")
        r = subprocess.run([os.environ.get("NODE", "node"), "test/mint-e2e-token.mjs"],
                           capture_output=True, text=True, cwd=ROOT, env=env)
        if r.returncode != 0:
            sys.exit(f"mint-e2e-token 失败：{r.stderr[-400:]}")
        cookie = mint_session_cookie(env)

        from playwright.sync_api import sync_playwright
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            ctx = browser.new_context(viewport={"width": 1280, "height": 900})
            ctx.add_cookies([{
                "name": "next-auth.session-token", "value": cookie,
                "url": BASE, "httpOnly": True, "sameSite": "Lax",
            }])
            page = ctx.new_page()
            console_errors = []
            page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)

            print("\n== T1 首页：已登录、主输入可用 ==")
            page.goto(BASE, wait_until="networkidle")
            check("未被踢去登录页", "/auth/signin" not in page.url, page.url)
            ta = page.locator("textarea").first
            check("主输入框可见", ta.is_visible())
            if ta.is_visible():
                ta.fill("上午9-11点写代码")
                check("输入可写入", "写代码" in ta.input_value())

            print("\n== T2 日历页：月视图网格真实渲染 ==")
            page.goto(f"{BASE}/calendar", wait_until="networkidle")
            check("未被踢去登录页", "/auth/signin" not in page.url, page.url)
            days = page.locator("[data-day]").count()
            check("月视图网格渲染（data-day ≥ 28）", days >= 28, f"实际 {days}")
            theme = page.evaluate("document.documentElement.getAttribute('data-theme')")
            check("默认主题 salt", theme == "salt", f"实际 {theme}")

            print("\n== T3 公开页与控制台卫生 ==")
            page.goto(f"{BASE}/download", wait_until="networkidle")
            check("下载页无需登录可访问", "/auth/signin" not in page.url, page.url)
            real_errors = [e for e in console_errors if "favicon" not in e.lower()]
            check("控制台零错误", len(real_errors) == 0, f"{len(real_errors)} 条：{real_errors[:2]}")

            page.screenshot(path=os.path.join(ROOT, "test", "ui-smoke-calendar.png"), full_page=True)
            browser.close()
    finally:
        if proc:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()

    print(f"\n{'=' * 46}\nUI 冒烟：{len(passed)} 通过 / {len(failed)} 失败")
    if failed:
        print("失败项：" + "；".join(failed))
    print(f"{'=' * 46}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
