// Public visual preference only. No financial or session data stored.
(() => {
  const root = document.documentElement, system = matchMedia('(prefers-color-scheme: dark)');
  let choice = 'auto';
  try { const saved = localStorage.getItem('portafoglio.theme'); if (['light','dark','auto'].includes(saved)) choice = saved; } catch {}
  const labels = {auto:'Automatico',light:'Chiaro',dark:'Scuro'};
  const icons = {auto:'monitor',light:'sun',dark:'moon'};
  function apply() {
    root.dataset.theme = choice === 'auto' ? (system.matches ? 'dark' : 'light') : choice;
    root.dataset.themeChoice = choice;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = root.dataset.theme === 'dark' ? '#0a1019' : '#e9eef4';
    const b = document.getElementById('theme-toggle');
    if (b) { b.setAttribute('aria-label','Tema: '+labels[choice]+'. Cambia tema'); b.title='Tema: '+labels[choice]; b.querySelector('use').setAttribute('href','/ui-icons.svg#i-'+icons[choice]); }
  }
  window.PortfolioTheme={set(v){if(!['auto','light','dark'].includes(v))throw Error('Tema non valido');localStorage.setItem('portafoglio.theme',v);choice=v;apply();}};
  system.addEventListener('change', apply);
  apply();
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    document.getElementById('theme-toggle')?.addEventListener('click', () => {
      choice = ({auto:'light',light:'dark',dark:'auto'})[choice];
      try { localStorage.setItem('portafoglio.theme',choice); } catch {}
      apply();
    });
  });
})();
