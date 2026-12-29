#!/usr/bin/env python3
"""1つの JSON から、Google スライド用の .pptx と Claude スライド用のファイルを作る。標準ライブラリだけで動く。
使い方: build_deck.py <spec.json> <出力フォルダ>   書き方は ../assets/example.json
座標は 1920x1080 の px。pptx では 1px = 6350 EMU、文字は px の半分が pt。"""
import datetime,html,json,struct,sys,unicodedata,zipfile
from pathlib import Path
if len(sys.argv)!=3: sys.exit(__doc__)
SPEC=Path(sys.argv[1]).resolve(); R=Path(sys.argv[2]).resolve(); D=json.loads(SPEC.read_text())
P_=R/'project'; (P_/'slides').mkdir(parents=True,exist_ok=True)
e=html.escape; br=lambda t:e(t).replace('\n','<br>')
IMG=D.get('images',{})
for k,v in IMG.items():
    v['path']=(SPEC.parent/v['file']).resolve(); b=v['path'].read_bytes()[:24]
    if b[1:4]!=b'PNG': sys.exit(f'PNG の画像にしてください: {v["path"]}')
    v['w'],v['h']=struct.unpack('>II',b[16:24])
def fit(k,w,h): v=IMG[k]; s=min(w/v['w'],h/v['h']); return round(v['w']*s),round(v['h']*s)
width=lambda t,size:sum(1 if unicodedata.east_asian_width(c) in 'WFA' else .56 for c in t)*size
def check(where,t,size,w,one=False):
    for line in t.split('\n'):
        full=width(line,size)
        if full>w and (one or full%w<size*2.5): print(f'折り返し: {where}「{line}」（{"1行に収まらない" if one else "最後の行が短い"}）')
U=6350
NS='xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
X='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
FONT='<a:latin typeface="Noto Sans JP"/><a:ea typeface="Noto Sans JP"/>'
class Sl:
    def __init__(s,layout): s.layout=layout; s.x=[]; s.imgs=[]; s.n=1
    def id(s): s.n+=1; return s.n
def xf(x,y,w,h,t='a'): return f'<{t}:xfrm><a:off x="{int(x*U)}" y="{int(y*U)}"/><a:ext cx="{int(w*U)}" cy="{int(h*U)}"/></{t}:xfrm>'
def paras(ps,align='l'):
    o=''
    for t,size,bold,color,before in ps:
        fill=f'<a:solidFill><a:schemeClr val="{color}"/></a:solidFill>' if not color[0].isdigit() and len(color)<6 else f'<a:solidFill><a:srgbClr val="{color}"/></a:solidFill>'
        o+=f'<a:p><a:pPr algn="{align}" marL="0" indent="0"><a:lnSpc><a:spcPct val="115000"/></a:lnSpc><a:spcBef><a:spcPts val="{int(before*50)}"/></a:spcBef><a:buNone/></a:pPr>'+'<a:br/>'.join(f'<a:r><a:rPr lang="ja-JP" sz="{int(size*50)}" b="{int(bold)}">{fill}{FONT}</a:rPr><a:t>{e(x)}</a:t></a:r>' for x in t.split('\n'))+'</a:p>'
    return o
def shape(s,x,y,w,h,ps=None,fill=None,line=None,geom='rect',pad=0,anchor='t',adj=None,name='Text'):
    i=s.id(); av=f'<a:avLst><a:gd name="adj" fmla="val {adj}"/></a:avLst>' if adj else '<a:avLst/>'
    f=f'<a:solidFill><a:srgbClr val="{fill}"/></a:solidFill>' if fill else '<a:noFill/>'
    l=f'<a:ln w="12700"><a:solidFill><a:srgbClr val="{line}"/></a:solidFill></a:ln>' if line else '<a:ln><a:noFill/></a:ln>'
    p=int(pad*U); body=paras(ps) if ps else '<a:p><a:endParaRPr lang="ja-JP"/></a:p>'
    s.x.append(f'<p:sp><p:nvSpPr><p:cNvPr id="{i}" name="{name} {i}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>{xf(x,y,w,h)}<a:prstGeom prst="{geom}">{av}</a:prstGeom>{f}{l}</p:spPr><p:txBody><a:bodyPr wrap="square" lIns="{p}" tIns="{p}" rIns="{p}" bIns="{p}" anchor="{anchor}"><a:noAutofit/></a:bodyPr><a:lstStyle/>{body}</p:txBody></p:sp>')
def title(s,t,kind='title'):
    i=s.id(); s.x.append(f'<p:sp><p:nvSpPr><p:cNvPr id="{i}" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="{kind}"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="ja-JP"/><a:t>{e(t)}</a:t></a:r></a:p></p:txBody></p:sp>')
def pic(s,k,x,y,w,h,line=True):
    i=s.id(); s.imgs.append(k); l='<a:ln w="12700"><a:solidFill><a:srgbClr val="D5E0DC"/></a:solidFill></a:ln>' if line else ''
    s.x.append(f'<p:pic><p:nvPicPr><p:cNvPr id="{i}" name="Screenshot" descr="{e(IMG[k]["alt"])}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId{len(s.imgs)+1}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{xf(x,y,w,h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{l}</p:spPr></p:pic>')
INK,MUT,GR,BR='14231E','4A5A54','176A56','1C7D65'
CARD=dict(fill='FCFDFD',line='D5E0DC',geom='roundRect',name='Card')
sl=[]; S=D['slides']; H={}
def img(k,w,h,cls,style=''): return f'<img class="{cls}" src="{e(IMG[k].get("blob") or "BLOB:"+k)}" alt="{e(IMG[k]["alt"])}" width="{w}" height="{h}" style="width:{w}px;height:{h}px;{style}">'
def build(d):
    t=d['type']; i=d['id']; ttl=d['title']; dark=t in('cover','steps'); s=Sl({'cover':1,'steps':3}.get(t,2)); title(s,ttl)
    check(i,ttl,96 if t=='cover' else 60,810 if t=='cover' else 1664,True); h=f'<h2>{e(ttl)}</h2>\n'
    if t=='cover':
        w,hh=fit(d['image'],820,700); y=(1080-hh)//2
        shape(s,128,500,810,110,[(d['lead'],36,0,'D8E9E4',0)]); shape(s,128,640,810,100,[(d.get('fine',' '),28,0,'B5D5CC',0)]); pic(s,d['image'],972,y,w,hh,False)
        check(i,d['lead'],36,800); h=f'<div class="cover-text"><h1>{e(ttl)}</h1><p class="lead">{br(d["lead"])}</p><p class="fine">{br(d.get("fine",""))}</p></div>\n'+img(d['image'],w,hh,'cover-shot',f'top:{y}px;')
    elif t=='map':
        pn=d['panel']; cs=d['cards']; assert len(cs)==4,'map の cards は4つ'
        shape(s,128,256,440,580,[(pn['title'],44,1,'F6F8F7',0)]+[(p,36,0,'F6F8F7',22) for p in pn['items']],BR,geom='roundRect',adj=5000,pad=48,name='Panel'); shape(s,604,510,88,72,fill=BR,geom='rightArrow',name='Arrow')
        for n,(a,b) in enumerate(cs): shape(s,728+(n%2)*544,256+(n//2)*302,520,278,[(a,44,1,GR,0),(b,28,0,MUT,12)],pad=40,adj=7000,**CARD); check(i,b,28,436)
        shape(s,128,870,1664,70,[(d['foot'],36,1,INK,0)]); check(i,d['foot'],36,1664,True)
        h+='<div class="flow"><div class="panel"><h3>'+e(pn['title'])+'</h3>'+''.join(f'<p>{e(p)}</p>' for p in pn['items'])+'</div><x-shape kind="arrow-right" class="arrow" style="background:#1C7D65"></x-shape><div class="views">'+''.join(f'<div class="card"><h3>{e(a)}</h3><p>{br(b)}</p></div>' for a,b in cs)+f'</div></div>\n<p class="foot">{e(d["foot"])}</p>'
    elif t=='cards':
        cs=d['cards']; n=len(cs); assert 2<=n<=5,'cards は2〜5個'; w=(1664-24*(n-1))/n
        shape(s,128,256,1664,140,[(d['field'],52,1,INK,0)],'FCFDFD',BR,'roundRect',30,'ctr',10000,'Input'); check(i,d['field'],52,1590,True)
        for j,(a,b,c) in enumerate(cs):
            shape(s,128+j*(w+24),436,w,340,[(a,36,1,GR,0),(b,36,1,INK,20),(c,28,0,MUT,12)],pad=28,adj=6000,**CARD); check(i,a,36,w-56,True); check(i,c,28,w-56)
        shape(s,128,816,1664,70,[(d['foot'],36,1,INK,0)])
        h+=f'<div class="field"><p>{e(d["field"])}</p></div>\n<div class="tokens" style="grid-template-columns:repeat({n},1fr)">'+''.join(f'<div class="card"><p class="tok">{e(a)}</p><h3>{e(b)}</h3><p>{br(c)}</p></div>' for a,b,c in cs)+f'</div>\n<p class="foot">{e(d["foot"])}</p>'
    elif t=='shot':
        k=d['image']; w,hh=fit(k,1030,700); left=d.get('side')=='left'; y=252+(700-hh)//2; pic(s,k,128 if left else 1792-w,y,w,hh); px=1230 if left else 128
        for j,(a,b) in enumerate(d['points']): shape(s,px,300+j*208,562,190,[(a,36,1,INK,0),(b,28,0,MUT,8)]); check(i,a,36,562,True); check(i,b,28,562)
        pt='<div class="points">'+''.join(f'<div><h3>{e(a)}</h3><p>{br(b)}</p></div>' for a,b in d['points'])+'</div>'; im=img(k,w,hh,'shot'); h+=f'<div class="split">{im+pt if left else pt+im}</div>'
    elif t=='steps':
        st=d['steps']; assert len(st)<=8,'steps は8個まで'; shape(s,128,220,1664,64,[(d['lead'],36,0,'D8E9E4',0)])
        for j,x in enumerate(st): shape(s,128+(j%4)*422,332+(j//4)*284,398,260,[(str(j+1),44,1,'A9DCCB',0),(x,32,0,'F6F8F7',16)],'1D5547',geom='roundRect',pad=32,adj=7000,name='Step'); check(i,x,32,334)
        h+=f'<p class="lead">{e(d["lead"])}</p>\n<div class="steps">'+''.join(f'<div class="step"><p class="num">{j}</p><p>{br(x)}</p></div>' for j,x in enumerate(st,1))+'</div>'
    elif t=='table':
        rows=[d['head']]+d['rows']; assert len(rows)<=6 and all(len(r)==3 for r in rows),'table は3列、見出しを入れて6行まで'; cols=[300,620,744]
        def cell(x,size,bold,color,first):
            no=lambda q:f'<a:{q} w="0"><a:noFill/></a:{q}>'; ln=lambda q:f'<a:{q} w="12700"><a:solidFill><a:srgbClr val="C9D6D1"/></a:solidFill></a:{q}>'
            return f'<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>{paras([(x,size,bold,color,0)])}</a:txBody><a:tcPr marL="{24*U}" marR="{24*U}" marT="{12*U}" marB="{12*U}" anchor="ctr">{no("lnL")}{no("lnR")}{no("lnT") if first else ln("lnT")}{ln("lnB")}<a:noFill/></a:tcPr></a:tc>'
        rh=min(128,560//max(1,len(rows)-1)); trs=''
        for n,r in enumerate(rows):
            trs+=f'<a:tr h="{(84 if n==0 else rh)*U}">'+''.join(cell(x,28 if n==0 else 32,int(n==0 or c==0),MUT if n==0 else GR if c==0 else INK,n==0) for c,x in enumerate(r))+'</a:tr>'
            for c,x in enumerate(r): check(i,x,32,cols[c]-48,True)
        s.x.append(f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{s.id()}" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>{xf(128,264,1664,84+rh*(len(rows)-1),"p")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1"/><a:tblGrid>'+''.join(f'<a:gridCol w="{c*U}"/>' for c in cols)+f'</a:tblGrid>{trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>')
        h+='<table><tr>'+''.join(f'<th>{e(x)}</th>' for x in rows[0])+'</tr>'+''.join('<tr>'+''.join(f'<td class="{"key" if c==0 else ""}">{e(x)}</td>' for c,x in enumerate(r))+'</tr>' for r in rows[1:])+'</table>'
    else: sys.exit(f'type が正しくありません: {t}')
    sl.append(s); H[i]=f'<section id="{i}" class="{"dark" if dark else "light"}" lang="ja">\n{h}\n<aside>{e(d["notes"])}</aside>\n</section>\n'
for d in S: build(d)
for f in (P_/'slides').glob('*.html'):
    if f.stem not in H: f.unlink()
for i,h in H.items(): (P_/'slides'/f'{i}.html').write_text(h)
css=(Path(__file__).parent.parent/'assets/deck.css').read_text(); (P_/'deck.css').write_text(css)
now=datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
(P_/'deck.json').write_text(json.dumps({"v":5,"createdOnFiles":{"v":1,"at":now},"lists":"css","format":{"v":1,"shared":["project/deck.css"]},"title":D['title'],"order":list(H),"cover":S[0]['id'],"sections":{"s1":{"description":D['title'],"start":S[0]['id']}},"faces":{"noto-sans-jp":{"family":"Noto Sans JP","href":"https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700&display=swap"}},"designSystems":[]},ensure_ascii=False,indent=1))
TREE='<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
def bg(c): return f'<p:bg><p:bgPr><a:solidFill><a:schemeClr val="{c}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
def tph(x,y,w,h,size,color): return f'<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>{xf(x,y,w,h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle><a:lvl1pPr algn="l"><a:defRPr sz="{size*50}" b="1"><a:solidFill><a:schemeClr val="{color}"/></a:solidFill>{FONT}</a:defRPr></a:lvl1pPr></a:lstStyle><a:p><a:r><a:rPr lang="ja-JP"/><a:t>タイトル</a:t></a:r></a:p></p:txBody></p:sp>'
def rels(l): return X+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+''.join(f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{t}" Target="{g}"/>' for i,(t,g) in enumerate(l,1))+'</Relationships>'
z=zipfile.ZipFile(R/'deck.pptx','w',zipfile.ZIP_DEFLATED); P='application/vnd.openxmlformats-officedocument.'
ov=[('ppt/presentation.xml',P+'presentationml.presentation.main+xml'),('ppt/slideMasters/slideMaster1.xml',P+'presentationml.slideMaster+xml'),('ppt/theme/theme1.xml',P+'theme+xml')]+[(f'ppt/slideLayouts/slideLayout{i}.xml',P+'presentationml.slideLayout+xml') for i in (1,2,3)]+[(f'ppt/slides/slide{i+1}.xml',P+'presentationml.slide+xml') for i in range(len(sl))]
z.writestr('[Content_Types].xml',X+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'+''.join(f'<Override PartName="/{a}" ContentType="{b}"/>' for a,b in ov)+'</Types>')
z.writestr('_rels/.rels',rels([('officeDocument','ppt/presentation.xml')]))
z.writestr('ppt/presentation.xml',X+f'<p:presentation {NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>'+''.join(f'<p:sldId id="{256+i}" r:id="rId{i+3}"/>' for i in range(len(sl)))+'</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>')
z.writestr('ppt/_rels/presentation.xml.rels',rels([('slideMaster','slideMasters/slideMaster1.xml'),('theme','theme/theme1.xml')]+[('slide',f'slides/slide{i+1}.xml') for i in range(len(sl))]))
clr={'dk1':INK,'lt1':'F6F8F7','dk2':'123F35','lt2':'E3EFEB','accent1':BR,'accent2':GR,'accent3':'4E9985','accent4':'86B9AA','accent5':'B45309','accent6':'B91C1C','hlink':GR,'folHlink':MUT}
f3='<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'*3
z.writestr('ppt/theme/theme1.xml',X+'<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="AppShowcase"><a:themeElements><a:clrScheme name="AppShowcase">'+''.join(f'<a:{k}><a:srgbClr val="{v}"/></a:{k}>' for k,v in clr.items())+'</a:clrScheme><a:fontScheme name="AppShowcase">'+''.join(f'<a:{m}><a:latin typeface="Noto Sans JP"/><a:ea typeface="Noto Sans JP"/><a:cs typeface=""/></a:{m}>' for m in ('majorFont','minorFont'))+f'</a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>{f3}</a:fillStyleLst><a:lnStyleLst>'+'<a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'*3+'</a:lnStyleLst><a:effectStyleLst>'+'<a:effectStyle><a:effectLst/></a:effectStyle>'*3+f'</a:effectStyleLst><a:bgFillStyleLst>{f3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>')
lv=lambda sz:''.join(f'<a:lvl{i}pPr marL="0" indent="0"><a:buNone/><a:defRPr sz="{sz}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>{FONT}</a:defRPr></a:lvl{i}pPr>' for i in range(1,6))
z.writestr('ppt/slideMasters/slideMaster1.xml',X+f'<p:sldMaster {NS}><p:cSld>{bg("bg1")}<p:spTree>{TREE}{tph(128,120,1664,90,60,"tx1")}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>'+''.join(f'<p:sldLayoutId id="{2147483648+i}" r:id="rId{i}"/>' for i in (1,2,3))+f'</p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="3000" b="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>{FONT}</a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>{lv(1600)}</p:bodyStyle><p:otherStyle>{lv(1600)}</p:otherStyle></p:txStyles></p:sldMaster>')
z.writestr('ppt/slideMasters/_rels/slideMaster1.xml.rels',rels([('slideLayout',f'../slideLayouts/slideLayout{i}.xml') for i in (1,2,3)]+[('theme','../theme/theme1.xml')]))
for i,(n,b,t) in enumerate([('表紙',bg('tx2'),tph(128,340,820,130,96,'bg1')),('タイトルのみ','',tph(128,120,1664,90,60,'tx1')),('タイトルのみ (濃色)',bg('tx2'),tph(128,120,1664,90,60,'bg1'))],1):
    z.writestr(f'ppt/slideLayouts/slideLayout{i}.xml',X+f'<p:sldLayout {NS} type="titleOnly" preserve="1"><p:cSld name="{n}">{b}<p:spTree>{TREE}{t}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>')
    z.writestr(f'ppt/slideLayouts/_rels/slideLayout{i}.xml.rels',rels([('slideMaster','../slideMasters/slideMaster1.xml')]))
for i,s in enumerate(sl,1):
    z.writestr(f'ppt/slides/slide{i}.xml',X+f'<p:sld {NS}><p:cSld><p:spTree>{TREE}{"".join(s.x)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>')
    z.writestr(f'ppt/slides/_rels/slide{i}.xml.rels',rels([('slideLayout',f'../slideLayouts/slideLayout{s.layout}.xml')]+[('image',f'../media/{k}.png') for k in s.imgs]))
for k,v in IMG.items(): z.write(v['path'],f'ppt/media/{k}.png')
z.close()
json.dump([d['notes'] for d in S],open(R/'notes.json','w'),ensure_ascii=False,indent=1)
import xml.dom.minidom as M
zz=zipfile.ZipFile(R/'deck.pptx'); [M.parseString(zz.read(n)) for n in zz.namelist() if n.endswith(('.xml','.rels'))]
pv=''.join(H.values())
for k,v in IMG.items(): pv=pv.replace(f'src="{e(v.get("blob") or "BLOB:"+k)}"',f'src="{v["path"].as_uri()}"')
(R/'preview.html').write_text('<meta charset=utf-8><link rel=stylesheet href="https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700&display=swap"><style>body{margin:0;width:3860px;display:grid;grid-template-columns:1920px 1920px;gap:20px;background:#888}section{box-sizing:border-box;width:1920px;height:1080px;position:relative;overflow:hidden}aside{display:none}x-shape{display:block;clip-path:polygon(0 25%,55% 25%,55% 0,100% 50%,55% 100%,55% 75%,0 75%)}'+css+'</style>'+pv)
miss=[k for k,v in IMG.items() if not v.get('blob')]
if miss: print('Claude スライドに送る前に、images の blob を書いて作り直す:',', '.join(miss))
print('できました:',R)
