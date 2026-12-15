// Telegram WebViews may focus Slint's hidden IME helper without opening the
// keyboard. Let the user tap a real input; keep submission and draft ownership
// in Slint, so cooldowns, failed sends and the send button share the same state.
export function createNativeChatInput(document, canvas, client) {
    const input = document.createElement('input');
    input.id = 'native-chat-input';
    input.type = 'text';
    input.hidden = true;
    input.placeholder = 'НАПИСАТЬ СООБЩЕНИЕ';
    input.setAttribute('aria-label', 'Написать сообщение');
    input.setAttribute('enterkeyhint', 'send');
    input.setAttribute('autocomplete', 'off');
    input.addEventListener('input', () => client.edit_chat_draft(input.value));
    input.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        client.edit_chat_draft(input.value);
        client.submit_chat_draft();
    });
    document.body.append(input);

    function hide() {
        input.blur();
        input.hidden = true;
    }

    return {
        sync(left, top, width, height, text, visible) {
            if (!visible) { hide(); return; }
            const rect = canvas.getBoundingClientRect();
            const scaleX = rect.width / client.viewport_width();
            const scaleY = rect.height / client.viewport_height();
            Object.assign(input.style, {
                left: `${rect.left + left * scaleX}px`,
                top: `${rect.top + top * scaleY}px`,
                width: `${width * scaleX}px`,
                height: `${height * scaleY}px`,
            });
            // Assigning even the same value resets selection in some WebViews.
            if (input.value !== text) input.value = text;
            input.hidden = false;
        },
        hide,
        remove() { hide(); input.remove(); },
    };
}
