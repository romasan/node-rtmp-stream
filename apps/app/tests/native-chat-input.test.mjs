import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeChatInput } from '../web/native-chat-input.mjs';

function fixture() {
    const listeners = {};
    const edits = [];
    let sends = 0;
    const input = {
        style: {}, value: '', hidden: true,
        setAttribute() {},
        addEventListener(type, listener) { listeners[type] = listener; },
        blur() { this.blurred = true; },
        remove() { this.removed = true; },
    };
    const document = { createElement: () => input, body: { append() {} } };
    const canvas = { getBoundingClientRect: () => ({ left: 2, top: 4, width: 750, height: 1000 }) };
    const client = { viewport_width: () => 375, viewport_height: () => 500,
        edit_chat_draft: text => edits.push(text), submit_chat_draft: () => sends++ };
    const editor = createNativeChatInput(document, canvas, client);
    return { editor, input, listeners, edits, sends: () => sends };
}

test('a real input receives taps without programmatic focus and follows canvas scaling', () => {
    const { editor, input } = fixture();
    editor.sync(10, 400, 300, 20, '', true);
    assert.equal(input.hidden, false);
    assert.equal(input.style.left, '22px');
    assert.equal(input.style.top, '804px');
    assert.equal(input.style.width, '600px');
    assert.equal(input.style.height, '40px');
    editor.hide();
    assert.equal(input.hidden, true);
    assert.equal(input.blurred, true);
});

test('typing, IME composition and Enter use the existing draft and send flow', () => {
    const f = fixture();
    f.editor.sync(0, 0, 300, 20, 'draft', true);
    f.input.value = 'こんにちは';
    f.listeners.input();
    assert.deepEqual(f.edits, ['こんにちは']);
    const enter = { key: 'Enter', preventDefault() {} };
    f.listeners.keydown({ ...enter, isComposing: true });
    f.listeners.keydown({ ...enter, keyCode: 229 });
    assert.equal(f.sends(), 0);
    f.listeners.keydown(enter);
    assert.equal(f.sends(), 1);
    f.editor.sync(0, 0, 300, 20, '', true);
    assert.equal(f.input.value, '', 'successful send clears the browser draft');
    f.editor.sync(0, 0, 300, 20, '', false);
    assert.equal(f.input.hidden, true, 'closing, logout and covering windows hide the input');
    f.editor.remove();
    assert.equal(f.input.removed, true);
});
