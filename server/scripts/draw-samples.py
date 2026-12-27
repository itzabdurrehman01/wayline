"""Draws the demo's sample scans. They are drawings, not pictures of anyone. Needs Pillow."""
import math, random
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont
W, H = 900, 1000
random.seed(7)
def layer(draw, blur, light):
    im = Image.new('L', (W, H), 0); draw(ImageDraw.Draw(im)); im = im.filter(ImageFilter.GaussianBlur(blur))
    return im.point(lambda v: int(v * light))
def add(*ims):
    out = Image.new('L', (W, H), 10)
    for i in ims: out = ImageChops.add(out, i)
    return out
def grain(im, n=14):
    return ImageChops.add(im, Image.effect_noise((W, H), n).point(lambda v: max(0, v - 118)))
def save(im, name):
    im = grain(im); d = ImageDraw.Draw(im); f = ImageFont.load_default(26)
    d.rectangle((0, H - 58, W, H), fill=0); d.text((24, H - 44), 'SAMPLE DRAWING, NOT A REAL PATIENT', fill=235, font=f)
    im.convert('L').save(f'samples/{name}.jpg', quality=72, optimize=True)
def chest():
    body = layer(lambda d: d.rounded_rectangle((110, 130, 790, 1100), 170, fill=255), 40, .42)
    lungs = layer(lambda d: [d.ellipse((190, 230, 425, 800), fill=255), d.ellipse((475, 230, 710, 800), fill=255)], 26, .36)
    body = ImageChops.subtract(body, lungs)
    def ribs(d):
        for i in range(9):
            y = 250 + i * 62
            for s in (-1, 1):
                pts = [(450 + s * (30 + t * 2.75), y - 46 * math.sin(t / 100 * math.pi) + t * .75) for t in range(0, 101, 4)]
                d.line(pts, fill=255, width=17, joint='curve')
        for s in (-1, 1): d.line([(450 + s * 30, 205), (450 + s * 170, 170), (450 + s * 300, 205)], fill=255, width=24, joint='curve')
    spine = layer(lambda d: [d.rounded_rectangle((420, 90 + i * 56, 480, 136 + i * 56), 10, fill=255) for i in range(17)], 7, .3)
    heart = layer(lambda d: d.polygon([(430, 470), (520, 480), (610, 640), (600, 730), (480, 770), (400, 740), (395, 600)], fill=255), 28, .4)
    floor = layer(lambda d: [d.ellipse((150, 750, 440, 1100), fill=255), d.ellipse((460, 770, 750, 1100), fill=255)], 20, .28)
    save(add(body, layer(ribs, 5, .2), spine, heart, floor), 'chest')
def bone():
    flesh = layer(lambda d: [d.rounded_rectangle((310, 600, 590, 1100), 100, fill=255), d.rounded_rectangle((270, 430, 640, 740), 110, fill=255), d.line([(330, 640), (170, 470)], fill=255, width=100)] + [d.line([(330 + i * 82, 520), (285 + i * 110, 130 + abs(i - 1.4) * 50)], fill=255, width=92) for i in range(4)], 22, .3)
    def hand(d):
        for i in range(4):
            x0, y0, x1, y1 = 350 + i * 70, 610, 285 + i * 110, 130 + abs(i - 1.4) * 50
            cut = [0, .4, .66, .84, 1]
            for a, b in zip(cut, cut[1:]):
                p, q = [(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t) for t in (a + .025, b - .025)]
                d.line([p, q], fill=255, width=26); [d.ellipse((c[0] - 20, c[1] - 17, c[0] + 20, c[1] + 17), fill=255) for c in (p, q)]
        for p, q in (((330, 640), (255, 560)), ((240, 545), (190, 490))): d.line([p, q], fill=255, width=28)
        for i in range(8): x, y = 365 + (i % 4) * 58, 660 + (i // 4) * 52; d.ellipse((x - 30, y - 27, x + 30, y + 27), fill=255)
        d.rounded_rectangle((345, 760, 455, 1100), 30, fill=255); d.rounded_rectangle((475, 775, 540, 1100), 24, fill=255)
    outer = layer(hand, 3, .5); inner = layer(hand, 15, .2)
    save(add(flesh, ImageChops.subtract(outer, inner)), 'bone')
def spine():
    body = layer(lambda d: d.rounded_rectangle((200, 0, 700, 1000), 60, fill=255), 60, .3)
    def bones(d):
        for i in range(8):
            y = 30 + i * 118; x = 450 + 34 * math.sin(i / 7 * math.pi)
            d.rounded_rectangle((x - 82, y, x + 82, y + 88), 16, fill=255)
            for s in (-1, 1): d.polygon([(x + s * 82, y + 30), (x + s * 160, y + 18), (x + s * 160, y + 44), (x + s * 82, y + 60)], fill=255)
    marks = layer(lambda d: [d.ellipse((450 + 34 * math.sin(i / 7 * math.pi) + s * 45 - 15, 45 + i * 118, 450 + 34 * math.sin(i / 7 * math.pi) + s * 45 + 15, 95 + i * 118), fill=255) for i in range(8) for s in (-1, 1)], 4, .22)
    save(add(body, layer(bones, 5, .42), marks), 'spine')
def ultrasound():
    fan = Image.new('L', (W, H), 0); ImageDraw.Draw(fan).pieslice((-330, -560, 1230, 930), 52, 128, fill=255)
    speck = Image.effect_noise((W // 3, H // 3), 90).resize((W, H)).filter(ImageFilter.GaussianBlur(2)).point(lambda v: int(v * .55))
    dark = layer(lambda d: [d.ellipse((330, 420, 540, 590), fill=255), d.ellipse((560, 600, 690, 680), fill=255)], 9, .5)
    lines = layer(lambda d: [d.arc((150 - i * 30, 150 + i * 120, 750 + i * 30, 420 + i * 125), 20, 160, fill=255, width=9) for i in range(4)] + [d.arc((322, 412, 548, 598), 0, 360, fill=255, width=7)], 4, .4)
    save(ImageChops.multiply(ImageChops.add(ImageChops.subtract(speck, dark), lines), fan.filter(ImageFilter.GaussianBlur(3))), 'ultrasound')
def head():
    skull = ImageChops.subtract(layer(lambda d: d.ellipse((170, 110, 730, 860), fill=255), 3, .9), layer(lambda d: d.ellipse((202, 142, 698, 828), fill=255), 4, .9))
    brain = layer(lambda d: d.ellipse((214, 156, 686, 814), fill=255), 8, .4)
    def folds(d):
        for i in range(46):
            a = i / 46 * math.tau; r = random.uniform(.72, .98); x, y = 450 + 225 * r * math.cos(a), 485 + 315 * r * math.sin(a)
            d.line([(x, y), (x - 70 * math.cos(a + .5), y - 80 * math.sin(a + .5)), (x - 85 * math.cos(a - .2), y - 110 * math.sin(a - .2))], fill=255, width=7, joint='curve')
        d.line([(450, 160), (450, 400)], fill=255, width=6); d.line([(450, 590), (450, 812)], fill=255, width=6)
    middle = layer(lambda d: [d.polygon([(440, 400), (385, 340), (375, 420), (425, 510)], fill=255), d.polygon([(460, 400), (515, 340), (525, 420), (475, 510)], fill=255)], 7, .32)
    save(ImageChops.subtract(ImageChops.subtract(add(skull, brain), layer(folds, 3, .14)), middle), 'head')
for f in (chest, bone, spine, ultrasound, head): f()
