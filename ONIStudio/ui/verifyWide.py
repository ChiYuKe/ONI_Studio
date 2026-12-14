from playwright.sync_api import sync_playwright
from pathlib import Path
import sys
root=Path('../bin/Release/net8.0-windows/ui/dist')
save=max((Path.home()/'Documents/Klei').rglob('*.sav'),key=lambda f:f.stat().st_size)
with sync_playwright() as p:
 b=p.chromium.launch(channel='msedge')
 page=b.new_page(viewport={'width':1384,'height':905})
 page.set_default_timeout(3500)
 def route(r):
  f=root/r.request.url.split('studio.example/')[1]
  if f.is_file():r.fulfill(path=f)
  else:r.abort()
 page.route('https://studio.example/**',route)
 page.on('pageerror',lambda e:print(e))
 page.goto('https://studio.example/index.html')
 page.get_by_role('button',name='地图编辑').first.click()
 page.locator('.terrain-host input[type=file]').set_input_files(save)
 page.locator('.atlas-tabs').get_by_text('星图',exact=True).click()
 svg=page.locator('.atlas-sky svg')
 box=page.locator('.atlas-sky').bounding_box()
 print(box,svg.bounding_box(),svg.locator('g').count(),svg.locator('.sky-cell').count())
 if svg.bounding_box()['width']<100:sys.exit(1)
 def pos():return svg.evaluate('s=>{const m=s.getScreenCTM();return [m.a,m.e,m.f]}')
 m=page.mouse
 a,x,y=pos()
 m.move(x+50,y+30);m.wheel(0,-300);page.wait_for_timeout(200)
 z,u,v=pos()
 assert z>a and abs(u+50*z/a-x-50)<1
 m.down(button='right');m.move(x+150,y+80,steps=5);m.up(button='right')
 _,xx,yy=pos()
 assert abs(xx-u-100)<1 and abs(yy-v-50)<1
 m.wheel(0,1500);page.wait_for_timeout(200)
 assert abs(pos()[0]-a)<0.01
 assert page.locator('.atlas-side').count()==0
 assert box['width']>1200
 page.screenshot(path='../../artifacts/sky-full-width.png')
 svg.locator('g > use').first.click();page.wait_for_timeout(200)
 assert svg.evaluate("s=>s.querySelector('g.is-current title').textContent").startswith('时空裂口')
 m.click(x,y);page.wait_for_timeout(200)
 assert '时空裂口' not in svg.evaluate("s=>s.querySelector('g.is-current title').textContent")
 m.move(x,y);m.wheel(0,-1400);page.wait_for_timeout(500)
 z,u,v=pos()
 assert abs(z/a-8)<0.01
 m.down(button='middle');m.move(x-90,y+60,steps=5);m.up(button='middle')
 _,xx,yy=pos()
 print('middle pan',xx-u,yy-v)
 assert abs(xx-u+90)<1 and abs(yy-v-60)<1
 m.move(10,10)
 page.wait_for_timeout(300)
 page.set_viewport_size({'width':900,'height':820})
 print(svg.bounding_box())
 assert svg.bounding_box()['height']>600
 page.locator('.atlas-tabs').get_by_text('星球',exact=True).click()
 page.locator('.atlas-details').wait_for()
 print('PASS')
 b.close()
