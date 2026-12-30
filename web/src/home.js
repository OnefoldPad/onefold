// The figures of the homepage: tokens that fold into one while the page scrolls, and small pictures of the product that move.
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
function $(i){return document.getElementById(i)}
function clamp(v,a,b){return v<a?a:v>b?b:v}
function seg(p,a,b){var t=clamp((p-a)/(b-a),0,1);return t*t*(3-2*t)}
function fmt(n){return Math.round(n).toLocaleString('en-US')}

/* reveal on scroll */
var rv=[].slice.call(document.querySelectorAll('.rv,.sheet,.check,.track'));
if('IntersectionObserver' in window&&!reduce){
  var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}})},{rootMargin:'0px 0px -12% 0px',threshold:.12});
  rv.forEach(function(e){io.observe(e)});
}else rv.forEach(function(e){e.classList.add('in')});

/* the fold scene */
var fold=$('fold'),stage=$('stage'),hL0=$('hL0'),hL1=$('hL1'),hR0=$('hR0'),hR1=$('hR1'),pgC=$('pgC'),
    fa=fold.querySelector('.fold-head .a'),fb=fold.querySelector('.fold-head .b'),box=fold.querySelector('.stage-box'),
    fl=$('flankL'),fr=$('flankR'),cap=$('capN'),lastN=-1;
/* past the middle a page shows its back */
function turn(h,a){h.style.transform='perspective(1800px) rotateY('+a+'deg)';h.classList.toggle('turned',Math.abs(a)>90)}
function drawFold(p){
  var l0=seg(p,.08,.26),r0=seg(p,.22,.40),l1=seg(p,.40,.58),r1=seg(p,.54,.72),grow=seg(p,.78,.94);
  turn(hL0,180*l0);turn(hR0,-180*r0);turn(hL1,180*l1);turn(hR1,-180*r1);
  hL1.style.opacity=1-seg(p,.585,.64);hR1.style.opacity=1-seg(p,.725,.78);
  var half=Math.max(280*((1-l0)+(1-l1)),280*((1-r0)+(1-r1))),vw=innerWidth,wide=vw>700;
  var need=264+2*half,bh=box.clientHeight-16;
  var end=wide?Math.min(1.14,bh/410):Math.min((vw-36)/264,1.3);
  var endNeed=wide?1016:264;
  var s=Math.min((vw-36)/Math.max(need,264+(endNeed-264)*grow),bh/410,.9+(end-.9)*grow);
  if(!wide)s=Math.max(s,.36);
  // on a phone the middle of what is still there stays in the middle of the screen
  if(!wide){var L=280*((1-l0)+(1-l1)),R=280*((1-r0)+(1-r1));s=Math.min(1.3,Math.max(.36,Math.min((vw-36)/(264+L+R),bh/(410+50*(1-grow)),.9+(end-.9)*grow)))}
  stage.style.transform=(wide?'':'translateX('+((L-R)/2*s)+'px) ')+'scale('+s+')';
  fl.style.opacity=fr.style.opacity=grow;
  fl.style.transform='translateX('+(-50*(1-grow))+'px)';fr.style.transform='translateX('+(50*(1-grow))+'px)';
  fa.style.opacity=1-seg(p,.66,.74);fb.style.opacity=seg(p,.74,.84);
  fa.style.transform='translateY('+(-18*seg(p,.66,.74))+'px)';fb.style.transform='translateY('+(18*(1-seg(p,.74,.84)))+'px)';
  var a=seg(p,.58,.66),b=seg(p,.72,.80);
  $('cHold').textContent=fmt(1204+525*a+547*b);$('cTrades').textContent=fmt(1870+653*a+662*b);
  $('cLiq').textContent=(31.6+10.1*a+10.7*b).toFixed(1)+' SOL';
  $('cStrong').style.opacity=(a+b)/2;$('cArea').style.opacity=.14*(a+b)/2;$('cWeak').style.opacity=.55*(1-(a+b)/2);
  var n=5-(l0>.98)-(r0>.98)-(l1>.98)-(r1>.98);
  if(n!==lastN){lastN=n;cap.textContent=n>1?n+' tokens':'1 token'}
  $('cIn').textContent=(a>.5?2:0)+(b>.5?2:0);
}
var ticking=false;
function onScroll(){if(ticking)return;ticking=true;requestAnimationFrame(function(){ticking=false;
  var r=fold.getBoundingClientRect(),total=r.height-innerHeight;
  if(r.bottom>-200&&r.top<innerHeight+200)drawFold(clamp(-r.top/total,0,1));
})}
if(reduce){drawFold(1)}else{addEventListener('scroll',onScroll,{passive:true});addEventListener('resize',onScroll);onScroll()}

/* partner: a feed that keeps arriving */
var feed=$('feed'),wal=['Hw8c...mP4s','2vJd...aR9k','Lx5e...3GtB','Pn4q...1WsE','Bq3n...6TyU','9hFz...Qe7b','Tc7w...8NfA','7xKp...9dQa','Zk2y...Vd6h','Gd9a...h5Xo'],fi=0,trades=214,traders=38;
function addRow(){
  var w=wal[fi%wal.length],self=w==='7xKp...9dQa',amt=[0.6,1.5,0.25,0.9,3.1,0.4,1.1,0.8,0.35,2.2][fi%10],sell=fi%4===2;fi++;
  var li=document.createElement('li');li.className='new'+(self?' self':'');
  li.innerHTML='<span>'+w+'</span><em>'+(sell?'sold ':'bought ')+amt.toFixed(2)+' SOL</em><span class="tag '+(self?'plain':'ok')+'">'+(self?'Own trade, earns nothing':'You earn')+'</span>';
  feed.insertBefore(li,feed.firstChild);feed.classList.remove('shift');void feed.offsetWidth;feed.classList.add('shift');
  if(feed.children.length>6)feed.removeChild(feed.lastChild);
  if(!self){trades++;if(fi%3===0)traders++;$('pTrades').textContent=trades;$('pTraders').textContent=traders}
}
/* swap: alone or as a group */
var swap=$('swap'),grp=false;
function flipSwap(){grp=!grp;swap.classList.toggle('group',grp);swap.querySelector('[data-a]').classList.toggle('on',!grp);swap.querySelector('[data-g]').classList.toggle('on',grp);$('swapGet').textContent=grp?'18,310 FISHER':'18,400 FISHER'}
swap.querySelector('.seg').addEventListener('click',flipSwap);

/* live chart */
var pts=[162.7,161.4,156.7,156.7,157.1,146.3,134.5,139.2,132.2,124.8,132.6,130.0,134.6,132.0,132.7,123.6,124.2,129.5,127.8,130.5,131.9,121.1,124.1,123.8,117.8,106.3,111.5,108.9,111.1,116.6,118.8,125.1,120.9,124.8,121.6,128.2,133.7,123.6,114.2,106.4,113.6,110.3,110.7,104.6,102.6,98.3,93.2,92.8,92.4,98.4,99.9,106.4,111.4,119.1,120.4,111.6],price=0.00002914;
function path(a,area){var n=a.length,d='';for(var i=0;i<n;i++){d+=(i?'L':'M')+(i*600/(n-1)).toFixed(1)+' '+a[i].toFixed(1)}return area?d+'L600 230L0 230Z':d}
function tickChart(){
  var last=pts[pts.length-1],nx=clamp(last+(Math.random()-.56)*16,26,190);pts.push(nx);pts.shift();
  ['chartA','chartB'].forEach(function(id){var c=$(id);c.querySelector('.ln').setAttribute('d',path(pts));c.querySelector('.ar').setAttribute('d',path(pts,true))});
  price*=1+(last-nx)/2600;$('livePrice').textContent=price.toFixed(8);
}
var names=['Buy','Buy','Sell','Buy'],ti=0;
function tickTrade(){var ul=$('trList'),li=document.createElement('li'),w=wal[(ti*3+1)%wal.length],sell=ti%4===2;ti++;
  li.innerHTML='<b class="'+(sell?'s':'b')+'">'+(sell?'Sell':'Buy')+'</b><span>'+w+'</span><span class="num">'+([0.5,1.8,0.22,0.95,3.4][ti%5]).toFixed(2)+' SOL</span><span>just now</span>';
  li.style.animation='rise .5s cubic-bezier(.2,.7,.2,1)';ul.insertBefore(li,ul.firstChild);ul.removeChild(ul.lastChild);
  var ago=['just now','6 s ago','19 s ago','37 s ago'];[].forEach.call(ul.children,function(x,i){x.lastChild.textContent=ago[i]})}
if(!reduce){
  var live={};
  function when(id,fn,ms){var el=$(id);if(!('IntersectionObserver' in window)){setInterval(fn,ms);return}
    new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){if(!live[id])live[id]=setInterval(fn,ms)}else{clearInterval(live[id]);live[id]=0}})},{threshold:.2}).observe(el)}
  when('feed',addRow,2600);when('swap',flipSwap,3800);when('chartA',tickChart,900);when('trList',tickTrade,3100);
}
