use std::{cell::RefCell, rc::Rc};
use slint::{ComponentHandle, LogicalPosition, PhysicalSize, platform::{Platform, PlatformError, PointerEventButton, WindowAdapter, WindowEvent, software_renderer::{MinimalSoftwareWindow, RepaintBufferType}}};

slint::slint! {
    import "../../../assets/fonts/CustomFont.ttf";
    import { ChatContent, StatisticsContent } from "../ui/player-windows.slint";
    export component HoverPreview inherits Window {
        callback open-link(string);
        out property <string> draft: chat.draft;
        StatisticsContent {
            x: 0px; y: 0px;
            width: 320px; height: 250px;
            total: "100"; online: 1;
            leaders: [{place: "1", name: "Player", area: "twitch", count: "100"}];
            players: [{place: "", name: "Online", area: "discord", count: ""}];
        }
        chat := ChatContent {
            x: 320px; y: 0px; width: 320px; height: 250px;
            authorized: true; nickname: "Me";
            days: [{label: "", messages: [
                {name: "Player", label: "Player", time: "13:50", area: "twitch", text: @markdown("<https://example.com/a/long/link/that/wraps/onto/several/lines>")},
                {name: "Other", label: "Other", time: "13:51", area: "discord", text: @markdown("Another message")},
            ]}];
            open-link(url) => { root.open-link(url); }
        }
    }
}

struct TestPlatform(Rc<MinimalSoftwareWindow>);
impl Platform for TestPlatform {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> { Ok(self.0.clone()) }
}

#[test]
fn rows_highlight_and_restore_without_blocking_chat_actions() {
    let window = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
    slint::platform::set_platform(Box::new(TestPlatform(window.clone()))).unwrap();
    window.set_size(PhysicalSize::new(640, 250));
    let ui = HoverPreview::new().unwrap();
    let links = Rc::new(RefCell::new(Vec::new()));
    let received = links.clone();
    ui.on_open_link(move |url| received.borrow_mut().push(url));
    ui.show().unwrap();
    let render = || {
        slint::platform::update_timers_and_animations();
        window.request_redraw();
        let mut pixels = vec![slint::Rgb8Pixel::default(); 640 * 250];
        window.draw_if_needed(|renderer| { renderer.render(&mut pixels, 640); });
        pixels.into_iter().map(|p| (p.r, p.g, p.b)).collect::<Vec<_>>()
    };
    let move_to = |x, y| window.window().dispatch_event(WindowEvent::PointerMoved { position: LogicalPosition::new(x, y) });
    let normal = render();
    // Native font metrics move rows between platforms. Discover their vertical
    // bounds by hovering through the panel, while requiring exactly two rows.
    let mut chat_rows = Vec::new();
    for (left, right) in [(13, 305), (326, 632)] {
        let mut row_bounds = Vec::new();
        for y in 0..217 {
            move_to(((left + right) / 2) as f32, y as f32);
            let hovered = render();
            let changed_rows: Vec<_> = (0..217)
                .filter(|&row| (left..=right).any(|x| hovered[row * 640 + x] != normal[row * 640 + x]))
                .collect();
            if let (Some(&top), Some(&last)) = (changed_rows.first(), changed_rows.last()) {
                let bounds = (top, last + 1);
                assert!(top <= y && y <= last, "hover must highlight the row under the pointer");
                if !row_bounds.contains(&bounds) { row_bounds.push(bounds); }
            }
        }
        assert_eq!(row_bounds.len(), 2, "both rows in panel {left} must highlight");
        for &(top, bottom) in &row_bounds {
            let y = (top + bottom) / 2;
            // Hover near either edge as well as over the name/message text.
            for x in [left + 2, (left + right) / 2, right - 2] {
                move_to(x as f32, y as f32);
                let hovered = render();
                for edge in [left, right] {
                    assert!((top..bottom).any(|row| {
                        let index = row * 640 + edge;
                        hovered[index].0 < normal[index].0
                    }), "the full row must darken at edge {edge} when hovering {x},{y}");
                }
                move_to(639., 249.);
                assert_eq!(render(), normal, "leaving a row must restore its background");
            }
        }
        if left > 320 { chat_rows = row_bounds; }
    }
    let click = |x, y| {
        move_to(x, y);
        let position = LogicalPosition::new(x, y);
        window.window().dispatch_event(WindowEvent::PointerPressed { position, button: PointerEventButton::Left });
        window.window().dispatch_event(WindowEvent::PointerReleased { position, button: PointerEventButton::Left });
    };
    let (top, bottom) = chat_rows[0];
    // Find the nickname and link hit areas within the actual first message.
    for y in top..bottom {
        click(370., y as f32);
        if !ui.get_draft().is_empty() { break; }
    }
    assert_eq!(ui.get_draft(), "@Player ");
    for y in (top..bottom).rev() {
        click(350., y as f32);
        if !links.borrow().is_empty() { break; }
    }
    assert_eq!(links.borrow().first().map(|url| url.to_string()), Some("https://example.com/a/long/link/that/wraps/onto/several/lines".to_owned()));
}
