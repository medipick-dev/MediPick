import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { MutationObserver, QueryClient } from '@tanstack/query-core';
import ts from 'typescript';

// Run the actual component's JSX event handlers without a browser or an API server.
// Explicit renders let us also exercise events queued before React disables the inputs.
const source = ts.createSourceFile(
    'HospitalManagement.tsx',
    readFileSync(new URL('./HospitalManagement.tsx', import.meta.url), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
);
const component = source.statements.find(
    (statement) => ts.isFunctionDeclaration(statement) && statement.name?.text === 'ReservationChanger'
);
assert.ok(component, 'ReservationChanger must exist');
const compiled = ts.transpileModule(component.getText(source), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React }
}).outputText;

function fixture(context) {
    const state = [];
    let cursor = 0;
    let observer;
    let closed = 0;
    let saved = 0;
    let refetched = 0;
    const requests = [];
    const pending = [];
    const client = new QueryClient({
        defaultOptions: { mutations: { retry: false, gcTime: Infinity } }
    });
    context.after(() => client.clear());
    const startAt = new Date(Date.now() + 86400000).toISOString();
    const dependencies = {
        React: { createElement },
        useState(initial) {
            const index = cursor++;
            if (!(index in state)) state[index] = initial;
            return [state[index], (value) => { state[index] = value; }];
        },
        useRef(initial) {
            const index = cursor++;
            if (!(index in state)) state[index] = { current: initial };
            return state[index];
        },
        useQuery() {
            return {
                data: {
                    items: ['slot-a', 'slot-b'].map((id) => ({
                        id, startAt, remaining: 1, closed: false
                    }))
                },
                refetch: async () => { refetched++; }
            };
        },
        useMutation(options) {
            if (!observer) observer = new MutationObserver(client, options);
            else observer.setOptions(options);
            return {
                ...observer.getCurrentResult(),
                mutate: (variables) => {
                    pending.push(observer.mutate(variables).catch((error) => ({ error })));
                }
            };
        },
        api: (url, options) => new Promise((resolve, reject) => {
            requests.push({ url, options, resolve, reject });
        }),
        base: '/hospital/manage',
        Modal: 'dialog',
        Loading: 'loading',
        ErrorNotice: 'error-notice',
        dateLabel: (value) => value,
        timeLabel: (value) => value,
        today: () => startAt.slice(0, 10),
        queryString: (values) => new URLSearchParams(values).toString()
    };
    const renderComponent = new Function(
        ...Object.keys(dependencies),
        compiled + '\nreturn ReservationChanger;'
    )(...Object.values(dependencies));
    function render() {
        cursor = 0;
        const tree = renderComponent({
            reservation: {
                id: 'reservation-1', doctorId: 'doctor-a', slotId: 'original', startAt,
                patientName: '환자', doctorName: '의료진'
            },
            doctors: ['doctor-a', 'doctor-b'].map((id) => ({ id, name: id, active: true })),
            userId: 'hospital-owner',
            close: () => { closed++; },
            saved: () => { saved++; }
        });
        const nodes = [];
        function visit(node) {
            if (Array.isArray(node)) node.forEach(visit);
            else if (node && typeof node === 'object' && node.props) {
                nodes.push(node);
                visit(node.props.children);
            }
        }
        visit(tree);
        const selects = nodes.filter((node) => node.type === 'select');
        return {
            doctor: selects[0].props,
            slot: selects[1].props,
            date: nodes.find((node) => node.type === 'input').props,
            submit: () => nodes.find((node) => node.type === 'form').props.onSubmit({
                preventDefault() {}
            }),
            dismiss: tree.props.close,
            busy: tree.props.busy
        };
    }
    return {
        render, requests, pending,
        state: () => ({ closed, saved, refetched, mutation: observer.getCurrentResult() })
    };
}

function change(control, value) {
    control.onChange({ target: { value, validity: { valid: true } } });
}

const flushRequest = () => new Promise((resolve) => setImmediate(resolve));

test('queued selection changes and duplicate submits cannot reset an in-flight reservation change', async (context) => {
    const form = fixture(context);
    change(form.render().slot, 'slot-a');
    const before = form.render();
    before.submit();
    // These handlers still see isPending=false from the render before submission.
    change(before.slot, 'slot-b');
    change(before.doctor, 'doctor-b');
    change(before.date, '2099-02-01');
    before.dismiss();
    before.submit();
    await flushRequest();

    const during = form.render();
    assert.equal(form.requests.length, 1);
    assert.equal(during.busy, true);
    for (const control of [during.doctor, during.date, during.slot])
        assert.equal(control.disabled, true);
    assert.equal(during.doctor.value, before.doctor.value);
    assert.equal(during.date.value, before.date.value);
    assert.equal(during.slot.value, 'slot-a');
    assert.equal(form.state().closed, 0);
    assert.deepEqual(JSON.parse(form.requests[0].options.body), { slotId: 'slot-a' });
    assert.deepEqual(form.state().mutation.variables, {
        slotId: 'slot-a', key: form.requests[0].options.headers['Idempotency-Key']
    });

    change(during.slot, 'slot-b');
    during.submit();
    assert.equal(form.state().mutation.isPending, true);
    assert.equal(form.pending.length, 1);
    form.requests[0].resolve({ id: 'reservation-1', slotId: 'slot-a' });
    await form.pending[0];
    assert.equal(form.state().saved, 1);
    assert.equal(form.render().busy, false);
});

test('failed changes unlock editing, preserve the retry key, and capture a new selection separately', async (context) => {
    const form = fixture(context);
    change(form.render().slot, 'slot-a');
    form.render().submit();
    await flushRequest();
    const firstKey = form.requests[0].options.headers['Idempotency-Key'];
    form.requests[0].reject(new Error('connection lost'));
    await form.pending[0];
    const retry = form.render();
    for (const control of [retry.doctor, retry.date, retry.slot])
        assert.equal(!!control.disabled, false);
    assert.equal(form.state().refetched, 1);
    retry.submit();
    await flushRequest();
    assert.equal(form.requests[1].options.headers['Idempotency-Key'], firstKey);
    assert.deepEqual(JSON.parse(form.requests[1].options.body), { slotId: 'slot-a' });
    form.requests[1].reject(new Error('slot unavailable'));
    await form.pending[1];

    change(form.render().slot, 'slot-b');
    form.render().submit();
    await flushRequest();
    assert.notEqual(form.requests[2].options.headers['Idempotency-Key'], firstKey);
    assert.deepEqual(JSON.parse(form.requests[2].options.body), { slotId: 'slot-b' });
    form.requests[2].resolve({ id: 'reservation-1', slotId: 'slot-b' });
    await form.pending[2];
    assert.equal(form.state().saved, 1);
    form.render().dismiss();
    assert.equal(form.state().closed, 1);
});
