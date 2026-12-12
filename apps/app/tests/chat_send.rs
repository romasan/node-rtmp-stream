use std::{cell::RefCell, rc::Rc};
use slint::{ComponentHandle, LogicalPosition, PhysicalSize, platform::{Platform, PlatformError, PointerEventButton, WindowAdapter, WindowEvent, software_renderer::{MinimalSoftwareWindow, RepaintBufferType}}};

slint::slint! {
    import "../../../assets/fonts/CustomFont.ttf";
    import { ChatContent, PlayerWindow } from "../ui/player-windows.slint";
    export component ChatPreview inherits Window {
        background: #31427a;
        in-out property <string> draft;
        in-out property <bool> authorized: true;
        in-out property <bool> sending;
        callback sent(string);
        PlayerWindow {
            x: 8px; y: 8px; width: root.width - 16px; height: root.height - 16px;
            title: "Чат";
            ChatContent {
                authorized: root.authorized; sending: root.sending; draft <=> root.draft;
                send(text) => { root.sent(text); }
            }
        }
    }
}
struct TestPlatform(Rc<MinimalSoftwareWindow>);
impl Platform for TestPlatform {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> { Ok(self.0.clone()) }
}
fn pointer(window: &MinimalSoftwareWindow, position: LogicalPosition, down: bool) {
    window.window().dispatch_event(if down {
        WindowEvent::PointerPressed { position, button: PointerEventButton::Left }
    } else {
        WindowEvent::PointerReleased { position, button: PointerEventButton::Left }
    });
}
fn click(window: &MinimalSoftwareWindow, position: LogicalPosition) {
    pointer(window, position, true);
    pointer(window, position, false);
}
fn key(window: &MinimalSoftwareWindow, text: slint::SharedString) {
    window.window().dispatch_event(WindowEvent::KeyPressed { text: text.clone() });
    window.window().dispatch_event(WindowEvent::KeyReleased { text });
}
fn capture(window: &MinimalSoftwareWindow, width: u32, height: u32, state: &str) {
    window.draw_if_needed(|renderer| {
        let mut pixels = vec![slint::Rgb8Pixel::default(); (width * height) as usize];
        renderer.render(&mut pixels, width as usize);
        if std::env::var_os("PIXELBATTLE_TEST_SCREENSHOTS").is_some() {
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../target/chat-send-{width}-{state}.png"));
            let mut encoder = png::Encoder::new(std::fs::File::create(path).unwrap(), width, height);
            encoder.set_color(png::ColorType::Rgb);
            encoder.write_header().unwrap().write_image_data(&pixels.iter().flat_map(|p| [p.r, p.g, p.b]).collect::<Vec<_>>()).unwrap();
        }
    });
}
#[test]
fn integrated_send_button_preserves_mouse_keyboard_and_disabled_behavior() {
    let window = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
    slint::platform::set_platform(Box::new(TestPlatform(window.clone()))).unwrap();
    let ui = ChatPreview::new().unwrap();
    let sent = Rc::new(RefCell::new(Vec::<String>::new()));
    ui.on_sent({ let sent = sent.clone(); move |text| sent.borrow_mut().push(text.to_string()) });
    ui.show().unwrap();
    for (width, height) in [(340, 280), (388, 320)] {
        window.set_size(PhysicalSize::new(width, height));
        ui.set_draft("".into());
        window.window().dispatch_event(WindowEvent::PointerExited);
        capture(&window, width, height, "default");
        let button = LogicalPosition::new(width as f32 - 35., height as f32 - 33.);
        window.window().dispatch_event(WindowEvent::PointerMoved { position: button });
        capture(&window, width, height, "hover");
        pointer(&window, button, true);
        capture(&window, width, height, "pressed");
        pointer(&window, button, false);
        assert!(sent.borrow().is_empty(), "an empty draft is never sent");
    }
    let button = LogicalPosition::new(353., 287.);
    ui.set_draft("hello".into());
    click(&window, button);
    assert_eq!(&*sent.borrow(), &["hello"]);
    ui.set_authorized(false);
    click(&window, button);
    ui.set_authorized(true);
    ui.set_sending(true);
    click(&window, button);
    assert_eq!(sent.borrow().len(), 1, "guests and pending requests cannot send");
    ui.set_sending(false);
    click(&window, button);
    key(&window, slint::platform::Key::Return.into());
    key(&window, slint::platform::Key::Space.into());
    assert_eq!(sent.borrow().len(), 4, "focused button sends once per mouse or keyboard activation");
    click(&window, LogicalPosition::new(100., 287.));
    key(&window, slint::platform::Key::Return.into());
    assert_eq!(sent.borrow().len(), 5, "Enter in the text input still sends");
}
