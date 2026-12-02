import asyncio, sys
from playwright.async_api import async_playwright
B="http://localhost:8765"
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await br.new_page(viewport={"width":1440,"height":900})
        errs=[]
        pg.on("console", lambda m: errs.append(m.text) if m.type=="error" else None)
        pg.on("pageerror", lambda e: errs.append("PAGEERR "+str(e)))
        await pg.goto(B)
        await pg.wait_for_selector(".auth-card")
        await pg.screenshot(path="/tmp/shots/01-auth.png")
        # register
        await pg.click("text=New here? Create an account")
        await pg.fill("input[name=username]","sara"); await pg.fill("input[name=password]","secret12"); await pg.fill("input[name=name]","Sara Karimova")
        await pg.click("button[type=submit]:has-text('Create account')")
        await pg.wait_for_selector(".page-head h1")
        await pg.wait_for_timeout(500)
        await pg.screenshot(path="/tmp/shots/02-home-empty.png", full_page=True)
        # universal input -> tutor
        await pg.fill("#uq","Explain recursion in Python")
        await pg.press("#uq","Enter")
        await pg.wait_for_selector(".answer h3", timeout=15000)
        await pg.wait_for_timeout(3500)
        await pg.screenshot(path="/tmp/shots/03-tutor-recursion.png")
        # go to check step
        for _ in range(6):
            if await pg.query_selector(".check-card"): break
            await pg.click("button[aria-label='Next step']"); await pg.wait_for_timeout(1500)
        await pg.click(".choice >> nth=0"); await pg.click("button:has-text('Check')"); await pg.wait_for_timeout(600)
        print("fb1:", await pg.inner_text(".feedback"))
        await pg.click(".choice >> nth=1"); await pg.click("button:has-text('Try again')"); await pg.wait_for_timeout(600)
        print("fb2:", await pg.inner_text(".feedback"))
        await pg.screenshot(path="/tmp/shots/04-check.png")
        await pg.click("button:has-text('Continue')"); await pg.wait_for_timeout(2500)
        await pg.click("button[aria-label='Next step']"); await pg.wait_for_timeout(2500)
        await pg.screenshot(path="/tmp/shots/05-flow.png")
        # other subjects
        for q,name in [("Teach me supply and demand","econ"),("How does photosynthesis work?","bio"),("Give me an overview of World War II","hist"),("Solve x^2 - x - 6 = 0","math"),("When do I use the present perfect?","eng"),("How does a neural network learn?","ai")]:
            await pg.fill("#tq", q); await pg.press("#tq","Enter")
            await pg.wait_for_function("document.querySelectorAll('.answer').length >= 1 && !document.querySelector('.thinking')", timeout=15000)
            await pg.wait_for_timeout(300)
            n = await pg.evaluate("document.querySelector('.answer.active .tiny')?.textContent")
            # jump to last step quickly
            total = await pg.evaluate("parseInt(document.querySelector('.counter').textContent.split(' of ')[1])")
            for i in range(total-1):
                await pg.click("button[aria-label='Next step']"); await pg.wait_for_timeout(250)
            await pg.wait_for_timeout(1900)
            await pg.screenshot(path=f"/tmp/shots/06-{name}.png")
            # mid step screenshot
            print(name, n, total)
        # quiz
        await pg.click(".answer.active button:has-text('Quiz me')")
        await pg.wait_for_selector(".quiz .qitem", timeout=10000)
        qs = await pg.query_selector_all(".quiz .qitem")
        for q in qs:
            c = await q.query_selector(".choice")
            if c: await c.click()
            else: await (await q.query_selector("input")).fill("3")
        await pg.click(".quiz button:has-text('Submit answers')")
        await pg.wait_for_selector(".quiz-result", timeout=8000)
        print("quiz:", await pg.inner_text(".quiz-result"))
        await pg.locator(".quiz").screenshot(path="/tmp/shots/07-quiz.png")
        # save lesson
        await pg.click(".answer.active button:has-text('Save')"); await pg.wait_for_timeout(400)
        # assistant
        await pg.click("a[data-id=assistant]"); await pg.wait_for_selector(".share-card")
        await pg.screenshot(path="/tmp/shots/08-assistant.png")
        await pg.click("button:has-text('Try a sample')"); await pg.wait_for_timeout(400)
        await pg.click("button:has-text('Get guidance')"); await pg.wait_for_selector(".target", timeout=8000); await pg.wait_for_timeout(900)
        await pg.click(".gstep >> nth=2"); await pg.wait_for_timeout(900)
        await pg.screenshot(path="/tmp/shots/09-assistant-result.png", full_page=True)
        # learning: add goal
        await pg.click("a[data-id=learning]"); await pg.wait_for_selector(".goal-form")
        await pg.fill(".goal-form input:not([type=date])","Pass the statistics exam"); await pg.fill(".goal-form input[type=date]","2026-12-20")
        await pg.click(".goal-form button"); await pg.wait_for_selector(".goalcard", timeout=8000); await pg.wait_for_timeout(400)
        await pg.screenshot(path="/tmp/shots/10-learning.png", full_page=True)
        await pg.click("a[data-id=progress]"); await pg.wait_for_selector(".tiles"); await pg.wait_for_timeout(300)
        await pg.screenshot(path="/tmp/shots/11-progress.png", full_page=True)
        await pg.click("a[data-id=library]"); await pg.wait_for_selector(".lib-grid"); await pg.wait_for_timeout(800)
        await pg.screenshot(path="/tmp/shots/12-library.png", full_page=True)
        await pg.click("a[data-id=home]"); await pg.wait_for_selector(".page-head"); await pg.wait_for_timeout(500)
        await pg.screenshot(path="/tmp/shots/13-home-real.png", full_page=True)
        await pg.click("a[data-id=settings]"); await pg.wait_for_selector(".settings-form"); await pg.wait_for_timeout(300)
        await pg.screenshot(path="/tmp/shots/14-settings.png", full_page=True)
        # demo data + light theme
        await pg.click("button:has-text('Load demo data')"); await pg.wait_for_selector(".banner.demo", timeout=8000); await pg.wait_for_timeout(600)
        await pg.screenshot(path="/tmp/shots/15-home-demo.png", full_page=True)
        await pg.click("button[title='Switch theme']"); await pg.wait_for_timeout(300)
        await pg.screenshot(path="/tmp/shots/16-home-light.png", full_page=True)
        await pg.click("a[data-id=tutor]"); await pg.fill("#tq","Teach me supply and demand"); await pg.press("#tq","Enter"); await pg.wait_for_timeout(8000)
        await pg.screenshot(path="/tmp/shots/17-tutor-light.png")
        mob = await br.new_page(viewport={"width":390,"height":844})
        await mob.context.add_cookies(await pg.context.cookies())
        await mob.goto(B+"/#/home"); await mob.wait_for_timeout(1200); await mob.screenshot(path="/tmp/shots/18-mobile.png", full_page=True)
        print("ERRORS:", errs)
        await br.close()
asyncio.run(main())
