// site.js - shared front-end behaviour loaded on every page via
//   <script src="assets/site.js" defer></script>
// Currently: the menu behind the hamburger (the button opens and closes it and aria-expanded carries its state; it also
// closes on Escape, on a press outside it, on a link, and when focus leaves it), the header's scroll 'stuck' edge, and
// --mnav-h, the header row's real height, which site.css adds 12px to for the room kept under the sticky header
// (scroll-padding-top; CSS alone holds a default for it when scripts are off).
// And the way into the app: every link marked data-app-path points at APP_ORIGIN + that path, and the
// html element gets class app-open once the app is public (APP_PUBLIC), which shows Log in and Try it in place
// of Join the beta. A local preview server (127.0.0.1 or localhost) and a Cloudflare preview address
// (<name>.meraqi-web.pages.dev, never the bare meraqi-web.pages.dev, which serves the live site) show the public state.
// And the Meraqi Jewels line and footer link, written by script only once JEWELS_PUBLIC is true, so the served HTML
// carries neither; they stay hidden on every preview too.
// And the clock in the header, just before the menu button, as the app's: a small dial beside the device's own time and
// zone, "10:21 PM PST", over the date, "Wed, Nov 5, 2026", the long zone name on hover; filled each second, so it
// appears only once it is right.
// The header and footer markup it works on is put into each page by functions/_middleware.js before the page is sent
// (a page holds only two marker elements), so it runs on the joined page once parsed.
// Each block guards itself, so it is inert on any page without the nav.
// See /ARCHITECTURE.md.

(function(){var n=document.getElementById('mnav');if(!n)return;var row=n.querySelector('.mnav-row');if(row){var setH=function(){document.documentElement.style.setProperty('--mnav-h',(row.offsetHeight+1)+'px');};setH();if(window.ResizeObserver)new ResizeObserver(setH).observe(row);}var b=document.getElementById('mnav-burger'),m=document.getElementById('mnav-drawer');if(b&&m){var open=function(){return n.classList.contains('open');},close=function(back){n.classList.remove('open');b.setAttribute('aria-expanded','false');if(back)b.focus();},outside=function(t){return t&&!m.contains(t)&&!b.contains(t);};b.addEventListener('click',function(){if(open())close();else{n.classList.add('open');b.setAttribute('aria-expanded','true');}});m.querySelectorAll('a').forEach(function(a){a.addEventListener('click',function(){close();});});document.addEventListener('keydown',function(e){if(e.key==='Escape'&&open())close(true);});document.addEventListener('click',function(e){if(open()&&outside(e.target))close();},true);n.addEventListener('focusout',function(e){if(open()&&outside(e.relatedTarget))close();});}window.addEventListener('scroll',function(){n.classList.toggle('stuck',window.scrollY>12);},{passive:true});})();

(function(){var APP_ORIGIN='https://dev.meraqi.ai',APP_PUBLIC=false,host=location.hostname;document.querySelectorAll('a[data-app-path]').forEach(function(a){a.href=APP_ORIGIN+a.getAttribute('data-app-path');});if(APP_PUBLIC||/^(127\.0\.0\.1|localhost)$/.test(host)||/^[a-z0-9-]+\.meraqi-web\.pages\.dev$/.test(host))document.documentElement.classList.add('app-open');})();

(function(){var c=document.getElementById('mnav-clock');if(!c)return;var shown='';function part(name){return c.querySelector('.mnav-'+name);}function turn(name,degrees){part(name).setAttribute('transform','rotate('+degrees+' 20 20)');}function zone(now,s){var p=new Intl.DateTimeFormat(undefined,{timeZoneName:s}).formatToParts(now).find(function(x){return x.type==='timeZoneName';});return p?p.value:'';}function tick(){var now=new Date(),t=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'}).format(now),z=zone(now,'short'),d=new Intl.DateTimeFormat(undefined,{weekday:'short',month:'short',day:'numeric',year:'numeric'}).format(now);if(t+z+d===shown)return;shown=t+z+d;var iana=Intl.DateTimeFormat().resolvedOptions().timeZone;c.dateTime=new Date(Math.floor(now.getTime()/60000)*60000).toISOString();c.title=zone(now,'long')+(iana&&iana!=='Etc/Unknown'?' ('+iana+')':'');turn('dial-hour',(now.getHours()%12)*30+now.getMinutes()/2);turn('dial-minute',now.getMinutes()*6);part('clock-hm').textContent=t;part('clock-zone').textContent=z;part('clock-date').textContent=d;c.hidden=false;}tick();setInterval(tick,1000);})();

(function(){var JEWELS_PUBLIC=false,JEWELS_URL='https://jewels.meraqi.ai';if(!JEWELS_PUBLIC)return;function link(){var a=document.createElement('a');a.href=JEWELS_URL;a.setAttribute('data-part','jewels');a.textContent='Meraqi Jewels';return a;}document.querySelectorAll('.mfoot-col').forEach(function(col){var h=col.querySelector('h2');if(h&&h.textContent==='Product')col.appendChild(link());});var studios=document.getElementById('studios');if(studios){var p=document.createElement('p');p.className='jewels-line t-body';p.setAttribute('data-part','jewels');p.appendChild(document.createTextNode('For jewelers, '));var a=link();p.appendChild(a);a.removeAttribute('data-part');studios.appendChild(p);}})();
