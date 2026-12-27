// Keep the disclosure outside the list so existing renderers can replace its children.
(() => {
  const selector = '#topic-filters,#fd-cats,#hot-chips,#ks-chips,#institutionGroupFilters';
  const mounted = new WeakSet();
  function mount(list) {
    if (mounted.has(list)) return;
    mounted.add(list);
    const row = document.createElement('div');
    row.className = 'category-strip';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.hidden = true;
    toggle.className = 'category-toggle';
    toggle.setAttribute('aria-controls', list.id);
    list.before(row);
    row.append(list, toggle);

    function expand(open) {
      row.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? '收起分类' : '展开全部分类');
    }
    let lastChoice;
    function measure() {
      if (!row.clientWidth || row.classList.contains('is-open')) return;
      toggle.hidden = true;
      toggle.hidden = list.scrollWidth <= list.clientWidth + 1;
      const active = list.querySelector('.active,[aria-pressed=true],.selected') ||
        (lastChoice && list.contains(lastChoice) ? lastChoice : null);
      if (!active || toggle.hidden) return;
      const box = list.getBoundingClientRect(), chip = active.getBoundingClientRect();
      if (chip.left < box.left || chip.right > box.right) {
        list.scrollLeft += chip.left - box.left - (box.width - chip.width) / 2;
      }
    }
    expand(false);
    toggle.onclick = () => {
      expand(!row.classList.contains('is-open'));
      measure();
    };
    list.addEventListener('click', event => {
      lastChoice = event.target.closest('button');
      if (!lastChoice) return;
      requestAnimationFrame(() => {
        expand(false);
        measure();
        if (!event.detail && document.activeElement === document.body)
          list.querySelector('.active,[aria-pressed=true]')?.focus({preventScroll:true});
      });
    }, true);
    row.addEventListener('keydown', event => {
      if (event.key === 'Escape' && row.classList.contains('is-open')) {
        expand(false);
        measure();
        toggle.focus({preventScroll:true});
      }
    });
    let width = 0;
    new ResizeObserver(() => {
      if (width === row.clientWidth) return;
      width = row.clientWidth;
      expand(false);
      measure();
    }).observe(row);
    new MutationObserver(measure).observe(list, {childList:true});
    document.fonts.ready.then(measure);
    measure();
  }
  document.querySelectorAll(selector).forEach(mount);
  const nav = document.querySelector('#h5CategoryFilters');
  if (nav) new MutationObserver(() => {
    const list = nav.querySelector('#institutionGroupFilters');
    if (list) mount(list);
  }).observe(nav, {childList:true,subtree:true});
})();
