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
    // Cover both player lists and several lines of a chat message, including its link.
    for (left, right, ys) in [(13, 305, vec![65., 113.]), (326, 632, vec![17., 35., 55.])] {
        for y in ys {
            move_to(((left + right) / 2) as f32, y);
            let hovered = render();
            for x in [left, right] {
                let index = y as usize * 640 + x;
                assert!(hovered[index].0 < normal[index].0, "row background must darken at {x},{y}: {:?} -> {:?}", normal[index], hovered[index]);
            }
            move_to(639., 249.);
            assert_eq!(render(), normal, "leaving a row must restore its background");
        }
    }
    for (x, y) in [(370., 17.), (350., 35.)] {
        move_to(x, y);
        let position = LogicalPosition::new(x, y);
        window.window().dispatch_event(WindowEvent::PointerPressed { position, button: PointerEventButton::Left });
        window.window().dispatch_event(WindowEvent::PointerReleased { position, button: PointerEventButton::Left });
    }
    assert_eq!(ui.get_draft(), "@Player ");
    assert!(!links.borrow().is_empty(), "chat links must remain clickable");
}
