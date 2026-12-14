// Clip the preview visually so the original highlighted source remains available to Copy.
document.querySelectorAll('article pre > code').forEach((code, index) => {
    if (code.closest('.walk')) return;

    const lines = code.querySelectorAll('tr').length || code.textContent.trimEnd().split('\n').length;
    if (lines < 24) return;

    const pre = code.parentElement;
    const wrapper = document.createElement('div');
    wrapper.className = 'code-fold';
    pre.before(wrapper);
    wrapper.append(pre);

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'code-fold-toggle';
    code.id ||= 'listing-' + (index + 1);
    toggle.setAttribute('aria-controls', code.id);
    wrapper.append(toggle);

    function setExpanded(expanded) {
        wrapper.classList.toggle('is-collapsed', !expanded);
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.textContent = expanded ? 'Collapse code' : `Show all ${lines} lines`;
    }

    setExpanded(false);
    toggle.addEventListener('click', () => {
        const expand = wrapper.classList.contains('is-collapsed');
        setExpanded(expand);
        // Keep the control on screen after the listing changes height.
        if (expand) pre.scrollIntoView({ block: 'nearest' });
        else toggle.scrollIntoView({ block: 'nearest' });
    });
});
