// Each step points at a line in the article's own Python listing.
const walkthroughs = {
    recursion: [
        {
            line: 'return helper()', phase: 'Inspect tool', next: 'Inspect helper',
            detail: 'The only call we find is helper(), and “helper” isn’t in our restricted set.',
            parent: 'Inspecting', link: 'Resolve helper', child: 'Pending',
        },
        {
            line: 'def helper():', phase: 'Follow the reference', next: 'Check calls',
            detail: 'We find helper in the globals of tool and pass the function itself to sandbox.',
            parent: 'Waiting', link: 'Inspect source', child: 'Inspecting',
        },
        {
            line: 'return os.listdir(".")', phase: 'Check helper', next: 'Return result',
            detail: '“os.listdir” is in our restricted set. We can block the call without executing it.',
            parent: 'Waiting', link: 'Return result', child: 'BLOCKED',
        },
        {
            line: 'return helper()', phase: 'Return to tool',
            detail: 'Since sandbox(helper) returned BLOCKED, sandbox(tool) returns that same result.',
            parent: 'BLOCKED', link: 'Same result', child: 'BLOCKED',
        },
    ],
    rebinding: [
        {
            line: 'return selected()', phase: 'Inspect tool', next: 'Check allowed',
            detail: 'We look up selected in the globals of tool. For now, it points to allowed.',
            target: 'allowed', expression: 'selected()', result: 'allowed()',
        },
        {
            line: 'return "allowed"', phase: 'Inspect allowed', next: 'Run tool',
            detail: 'We find no calls in allowed, so our checker approves tool.',
            target: 'allowed', expression: 'sandbox(tool)', result: 'APPROVED',
        },
        {
            line: 'selected = blocked', phase: 'Run tool', next: 'Call selected',
            detail: 'Since we declared selected as a global, this assignment changes its binding.',
            target: 'blocked', expression: 'selected', result: 'blocked',
        },
        {
            line: 'return selected()', phase: 'Call selected', next: 'Inspect again',
            detail: 'We now call blocked, which in turn calls os.listdir(".").',
            target: 'blocked', expression: 'selected()', result: 'blocked()',
        },
        {
            line: 'return os.listdir(".")', phase: 'Inspect tool again',
            detail: 'Even after tool returns, selected still points to blocked. This time we find os.listdir.',
            target: 'blocked', expression: 'sandbox(tool)', result: 'BLOCKED',
        },
    ],
};

function showStack(view, step) {
    const [parent, child] = view.querySelectorAll('.walk-frame');
    const link = view.querySelector('.walk-link');
    const returning = step.child === 'BLOCKED';
    parent.lastElementChild.textContent = step.parent;
    child.lastElementChild.textContent = step.child;
    parent.classList.toggle('current', step.parent !== 'Waiting');
    child.classList.toggle('current', step.parent === 'Waiting');
    link.lastElementChild.textContent = step.link;
    link.classList.toggle('returning', returning);
    link.firstElementChild.textContent = returning ? '↑' : '↓';
}

function showBinding(view, step) {
    const pointer = view.querySelector('.walk-pointer');
    const motion = pointer.querySelector('animate');
    const from = pointer.getAttribute('y2');
    const to = step.target === 'allowed' ? '16.67%' : '83.33%';
    if (from !== to) {
        pointer.setAttribute('y2', to);
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches && motion.beginElement) {
            motion.setAttribute('from', from);
            motion.setAttribute('to', to);
            motion.beginElement();
        }
    }
    for (const target of view.querySelectorAll('.walk-targets span')) {
        target.classList.toggle('current', target.textContent === step.target);
    }
    const result = view.querySelector('.walk-result');
    result.firstElementChild.textContent = step.expression;
    result.lastElementChild.textContent = step.result;
}

function setupWalkthrough(view) {
    const steps = walkthroughs[view.dataset.example];
    if (!steps) return;

    const rows = [...view.querySelectorAll('pre tr')];
    const highlights = steps.map(step =>
        rows.find(row => row.lastElementChild.textContent.trim() === step.line)
    );
    // Leave the normal code block in place if an edit invalidates the walkthrough.
    if (highlights.includes(undefined)) return;

    let index = 0;
    const back = view.querySelector('.walk-back');
    const next = view.querySelector('.walk-next');

    function render() {
        const step = steps[index];
        rows.forEach(row => row.classList.toggle('current', row === highlights[index]));
        view.querySelector('.walk-count').textContent = `Step ${index + 1} of ${steps.length}`;
        view.querySelector('.walk-phase').textContent = step.phase;
        view.querySelector('.walk-detail').textContent = step.detail;
        back.disabled = index === 0;
        next.textContent = step.next || 'Start over';

        if (view.dataset.example === 'recursion') showStack(view, step);
        else showBinding(view, step);
    }

    back.addEventListener('click', () => {
        index--;
        render();
    });
    next.addEventListener('click', () => {
        index = (index + 1) % steps.length;
        render();
    });

    render();
    view.classList.add('interactive');
    view.querySelectorAll('[hidden]').forEach(element => element.hidden = false);
}

document.querySelectorAll('.walk').forEach(setupWalkthrough);
