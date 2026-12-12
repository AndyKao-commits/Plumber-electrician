from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).parent / 'line-menu-assets'
OUT.mkdir(exist_ok=True)
BG, WHITE, INK, MUTED, PRIMARY, ACCENT, LINE = '#EEF3F4', '#FFFFFF', '#17303D', '#4A6572', '#1B3A4B', '#1F7A74', '#D5E1E5'
FONT = 'C:/Windows/Fonts/NotoSansTC-VF.ttf'

def txt(d, xy, label, size, color):
    f = ImageFont.truetype(FONT, size)
    f.set_variation_by_name('Bold')
    d.text(xy, label, font=f, fill=color, anchor='mm')

def symbol(d, x, y, kind):
    w = 12
    line = lambda points: d.line(points, fill=PRIMARY, width=w, joint='curve')
    if kind in ('photo','repair'):
        d.rounded_rectangle((x-112,y-82,x+112,y+82), radius=22, outline=PRIMARY, width=w)
        d.ellipse((x+48,y-47,x+82,y-13), outline=ACCENT, width=w)
        line([(x-96,y+60),(x-30,y-8),(x+12,y+33),(x+45,y+2),(x+96,y+60)])
    elif kind in ('attendance','team'):
        d.rounded_rectangle((x-105,y-85,x+105,y+90), radius=20, outline=PRIMARY, width=w)
        line([(x-105,y-32),(x+105,y-32)])
        for z in (-55,55): line([(x+z,y-105),(x+z,y-62)])
        for z in (-55,0,55):
            for t in (2,48): d.ellipse((x+z-10,y+t-10,x+z+10,y+t+10), fill=ACCENT)
    elif kind in ('location','site'):
        d.ellipse((x-77,y-101,x+77,y+53), outline=PRIMARY, width=w)
        d.ellipse((x-22,y-46,x+22,y-2), outline=ACCENT, width=w)
        line([(x-67,y+29),(x,y+107),(x+67,y+29)])
    elif kind in ('expense','finance','quote'):
        d.rounded_rectangle((x-100,y-105,x+100,y+105), radius=19, outline=PRIMARY, width=w)
        for yy,half in [(-43,62),(4,55),(51,40)]: line([(x-62,y+yy),(x+half,y+yy)])
    elif kind in ('todo','approval'):
        d.rounded_rectangle((x-100,y-105,x+100,y+105), radius=19, outline=PRIMARY, width=w)
        for yy in (-43,4,51):
            line([(x-62,y+yy),(x-48,y+yy+13),(x-25,y+yy-14)])
            line([(x-1,y+yy),(x+62,y+yy)])
    elif kind in ('website','settings'):
        d.ellipse((x-103,y-103,x+103,y+103), outline=PRIMARY, width=w)
        d.ellipse((x-42,y-103,x+42,y+103), outline=ACCENT, width=9)
        for yy,half in [(-58,79),(0,103),(58,79)]: line([(x-half,y+yy),(x+half,y+yy)])
    else:
        d.rounded_rectangle((x-103,y-78,x+103,y+78), radius=34, outline=PRIMARY, width=w)
        for xx in (-50,0,50): d.ellipse((x+xx-10,y-10,x+xx+10,y+10), fill=ACCENT)

def card(d, box, label, kind):
    x0,y0,x1,y1 = box
    d.rounded_rectangle((x0+28,y0+24,x1-28,y1-24), radius=44, fill=WHITE, outline=LINE, width=4)
    x=(x0+x1)//2
    y=y0+248
    symbol(d,x,y,kind)
    txt(d,(x,y+273),label,128,INK)
    d.rounded_rectangle((x-54,y1-94,x+54,y1-82), radius=6, fill=ACCENT)

work=[('上傳照片','photo'),('出勤打卡','attendance'),('紀錄地點','location'),('記帳','expense'),('待辦事項','todo'),('進入網站','website')]
manage=[('申請審核','approval'),('團隊出勤','team'),('工地管理','site'),('工程收支','finance'),('報價管理','quote'),('管理後台','settings')]
for name,items,admin in [('staff',work,False),('admin_work',work,True),('admin_manage',manage,True)]:
    im=Image.new('RGB',(2500,1686),BG); d=ImageDraw.Draw(im)
    height=750 if admin else 843
    for i,item in enumerate(items):
        row,col=divmod(i,3); x=(0,833,1667)[col]; width=(833,834,833)[col]
        card(d,(x,row*height,x+width,(row+1)*height),*item)
    if admin:
        d.line((0,1500,2500,1500),fill=LINE,width=4)
        d.rounded_rectangle((1690,1526,2472,1660),radius=27,fill=PRIMARY)
        txt(d,(2081,1593),'管理頁  ›' if name=='admin_work' else '‹  工作頁',76,WHITE)
    im.save(OUT / (name+'.png'),optimize=True)
im=Image.new('RGB',(2500,843),BG); d=ImageDraw.Draw(im)
for i,item in enumerate([('我要報修','repair'),('我要詢價','quote'),('其他詢問','chat')]):
    x=(0,833,1667)[i]; card(d,(x,0,x+(833,834,833)[i],843),*item)
im.save(OUT/'visitor.png',optimize=True)
for p in OUT.glob('*.png'): print(p.name,p.stat().st_size)
