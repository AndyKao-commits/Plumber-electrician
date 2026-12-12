from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).parent / 'line-menu-assets'
OUT.mkdir(exist_ok=True)
BG, WHITE, INK, MUTED, PRIMARY, ACCENT, LINE = '#EEF3F4', '#FFFFFF', '#17303D', '#4A6572', '#1B3A4B', '#1F7A74', '#D5E1E5'
FONT = 'C:/Windows/Fonts/NotoSansTC-VF.ttf'

def txt(d, xy, label, size, color):
    d.text(xy, label, font=ImageFont.truetype(FONT, size), fill=color, anchor='mm')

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

def card(d, box, label, caption, kind):
    x0,y0,x1,y1 = box
    d.rounded_rectangle((x0+28,y0+24,x1-28,y1-24), radius=44, fill=WHITE, outline=LINE, width=4)
    x=(x0+x1)//2
    y=y0+(236 if y1-y0>700 else 202)
    symbol(d,x,y,kind)
    txt(d,(x,y+225),label,86,INK)
    txt(d,(x,y+310),caption,43,MUTED)
    d.rounded_rectangle((x-54,y1-94,x+54,y1-82), radius=6, fill=ACCENT)

work=[('�W�ǷӤ�','�I�u�Ӥ�','photo'),('�X�ԥ��d','�W�U�Z����','attendance'),('�����a�I','�I�u����','location'),('�O�b','��X�P����','expense'),('�ݿ�ƶ�','�d�ݤu�@','todo'),('�i�J����','�u�{�ޮa','website')]
manage=[('�ӽмf��','�ݳB�z�ӽ�','approval'),('�ζ��X��','��������','team'),('�u�a�޲z','�I�u�ץ�','site'),('�u�{����','�b�Ȭ���','finance'),('�����޲z','�u�{����','quote'),('�޲z��x','�޲z�]�w','settings')]
for name,items,admin in [('staff',work,False),('admin_work',work,True),('admin_manage',manage,True)]:
    im=Image.new('RGB',(2500,1686),BG); d=ImageDraw.Draw(im)
    height=750 if admin else 843
    for i,item in enumerate(items):
        row,col=divmod(i,3); x=(0,833,1667)[col]; width=(833,834,833)[col]
        card(d,(x,row*height,x+width,(row+1)*height),*item)
    if admin:
        d.line((0,1500,2500,1500),fill=LINE,width=4)
        d.rounded_rectangle((1690,1526,2472,1660),radius=27,fill=PRIMARY)
        txt(d,(2081,1593),'�޲z��  ?' if name=='admin_work' else '?  �u�@��',60,WHITE)
    im.save(OUT / (name+'.png'),optimize=True)
im=Image.new('RGB',(2500,843),BG); d=ImageDraw.Draw(im)
for i,item in enumerate([('�ڭn����','�y�z���D','repair'),('�ڭn�߻�','�����ݨD','quote'),('��L�߰�','�ǰe�T��','chat')]):
    x=(0,833,1667)[i]; card(d,(x,0,x+(833,834,833)[i],843),*item)
im.save(OUT/'visitor.png',optimize=True)
for p in OUT.glob('*.png'): print(p.name,p.stat().st_size)

