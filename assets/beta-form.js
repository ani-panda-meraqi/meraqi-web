// beta-form.js - the beta sign-up form, on the page that has one (form[data-beta]): the home page's coral band.
//   <script src="assets/beta-form.js" defer></script>
// data-beta names the page (home). It is sent to /api/waitlist as
// source, and the function stores it only if it is on its fixed list, so each row
// records which page the sign-up came from. The page confirms only when the function
// says the row was read back from the table (saved === true).

(function(){
  // The mark that opens an error line. A constant string, so nothing from the page or the server reaches markup
  // through it; the line's own words are still set with textContent.
  function warning(){
    var t = document.createElement('template');
    t.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5 21.5 20h-19z"/><path d="M12 10v4.5"/><path d="M12 17.2v.3"/></svg>';
    return t.content.firstChild;
  }
  function wire(form){
    form.addEventListener('submit', async function(e){
      e.preventDefault();
      var input = form.querySelector('input[type=email]');
      var btn = form.querySelector('button');
      if(btn.getAttribute('aria-disabled') === 'true') return;
      var email = (input.value || '').trim();
      if(!email) return;
      var label = btn.textContent;
      var next = form.nextElementSibling;
      var status = (next && next.classList.contains('capture-status')) ? next : null;
      var msg = 'Could not save right now. Please try again.';
      // Busy, and never `disabled`: that would take the keyboard's place away from the form.
      btn.setAttribute('aria-busy', 'true'); btn.setAttribute('aria-disabled', 'true'); input.readOnly = true;
      btn.textContent = 'Adding you...';
      if(status){ status.textContent = ''; status.classList.remove('err'); }
      try{
        var res = await fetch('/api/waitlist', {
          method:'POST',
          headers:{'content-type':'application/json'},
          body: JSON.stringify({ email: email, hp: (form.hp ? form.hp.value : ''), source: form.getAttribute('data-beta') || '' })
        });
        var data = null;
        try{ data = await res.json(); }catch(_){}
        // Confirm only when the server says the row is in the table (it reads it back first).
        if(res.ok && data && data.saved === true){
          btn.removeAttribute('aria-busy');
          // Success stays on screen. Built with DOM calls so the typed address can never inject markup.
          if(status){
            var strong = document.createElement('strong');
            strong.textContent = email;
            status.append("You're on the list. We'll email you at ", strong, " when your slot opens.");
            form.hidden = true;
            status.focus();
          } else {
            btn.textContent = "You're on the list ✓";
          }
          return;
        }
        if(data && data.error) msg = data.error;
      }catch(err){
        msg = 'Could not reach the server. Check your connection and try again.';
      }
      btn.textContent = label; btn.removeAttribute('aria-busy'); btn.removeAttribute('aria-disabled'); input.readOnly = false;
      if(status){ status.classList.add('err'); status.append(warning(), msg); }
      input.focus();
    });
  }
  document.querySelectorAll('form[data-beta]').forEach(wire);
})();
