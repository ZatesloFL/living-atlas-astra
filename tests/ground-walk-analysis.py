"""Measure registered ground residuals in the captured walk frames (NumPy/Pillow).

Run after ground-walk-browser.cjs. This reads original screenshots, never edits
them. Residual includes sampling/lighting changes, so it is a comparison aid,
not a perceptual score or a claim about physical phone smoothness.
"""
import json,sys
from pathlib import Path
import numpy as np
from PIL import Image
root=Path('lane/evidence/ground-walk-2026-12-08')
def homography(frame,w,h,y=.0325):
    m=np.array(frame['viewProjection']).reshape((4,4),order='F')
    p=m[[0,1,3]][:,[0,2,3]].copy()
    p[:,2]+=m[[0,1,3],1]*y
    return np.array([[w/2,0,w/2],[0,-h/2,h/2],[0,0,1]])@p

def residual(label,variant):
    data=json.loads((root/f'{label}-{variant}.json').read_text())
    results={}
    for name,walk in data['walks'].items():
        fs=walk['frames']; w,h=384,768
        xx,yy=np.meshgrid(np.arange(int(w*.3),int(w*.7))+.5,np.arange(int(h*.9),int(h*.98))+.5)
        xy=np.stack([xx.flatten(),yy.flatten(),np.ones(xx.size)])
        rows=[]
        for n in range(1,len(fs)):
            d=Path('/tmp/atlas-ground-frames')/f'{label}-{variant}'/name
            prev=np.asarray(Image.open(d/f'{n-1:03d}.png').convert('RGB'),dtype=float)
            cur=np.asarray(Image.open(d/f'{n:03d}.png').convert('RGB'),dtype=float)
            ground=np.linalg.inv(homography(fs[n],w,h))@xy
            ground/=ground[2]
            q=homography(fs[n-1],w,h)@ground
            q=q[:2]/q[2];q-=.5
            x0=np.floor(q[0]).astype(int);y0=np.floor(q[1]).astype(int)
            valid=(x0>=0)&(x0<w-1)&(y0>=0)&(y0<h-1)
            # Central paving only, away from the Commons' path end and the
            # Square's raised cross-strips. The lower ROI clears the fountain.
            if name.startswith('commons'):
                valid&=(ground[0]<21.7)
            else:
                nearest=np.min(np.abs(ground[1,None,:]-np.arange(-12.9,11,1.5)[:,None]),axis=0)
                valid&=(nearest>.08)
            if valid.sum()<500:
                rows.append({'frame':n,'pixels':int(valid.sum()),'omitted':'Central paving has left the ROI.'})
                continue
            x0=x0[valid];y0=y0[valid]
            fx=(q[0,valid]-x0)[:,None];fy=(q[1,valid]-y0)[:,None]
            warped=(1-fx)*(1-fy)*prev[y0,x0]+fx*(1-fy)*prev[y0,x0+1]+(1-fx)*fy*prev[y0+1,x0]+fx*fy*prev[y0+1,x0+1]
            pixels=cur[(xy[1,valid]-.5).astype(int),(xy[0,valid]-.5).astype(int)]
            delta=np.abs(warped-pixels).mean(axis=1)
            rows.append({'frame':n,'pixels':int(valid.sum()),'mean':float(delta.mean()),'p95':float(np.percentile(delta,95)),'above8':float((delta>8).mean()),'dprChanged':fs[n]['dpr']!=fs[n-1]['dpr']})
        moving=[r for r in rows if 6<=r['frame']<=40 and 'mean' in r]
        rest=[r for r in rows if (r['frame']<6 or r['frame']>40) and 'mean' in r]
        results[name]={'movingFrames':len(moving),'movingMean':float(np.mean([r['mean'] for r in moving])),'movingP95':float(np.mean([r['p95'] for r in moving])),'movingAbove8':float(np.mean([r['above8'] for r in moving])),'restMean':float(np.mean([r['mean'] for r in rest])),'frames':rows}
    return results
if __name__=='__main__':
    label,variant=sys.argv[1:3]
    result=residual(label,variant)
    (root/f'{label}-{variant}-residual.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({k:{p:v for p,v in r.items() if p!='frames'} for k,r in result.items()},indent=2))
