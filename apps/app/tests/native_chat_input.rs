use std::{cell::RefCell, rc::Rc};
use slint::{ComponentHandle, LogicalPosition, PhysicalSize, platform::{Platform, PlatformError, PointerEventButton, WindowAdapter, WindowEvent, software_renderer::{MinimalSoftwareWindow, RepaintBufferType}}};

slint::include_modules!();

struct TestPlatform(Rc<MinimalSoftwareWindow>);
impl Platform for TestPlatform {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> {
        Ok(self.0.clone())
    }
}

fn update(window: &MinimalSoftwareWindow) {
    slint::platform::update_timers_and_animations();
    window.draw_if_needed(|renderer| {
        let mut pixels = vec![slint::Rgb8Pixel::default(); (window.size().width * window.size().height) as usize];
        renderer.render(&mut pixels, window.size().width as usize);
    });
    slint::platform::update_timers_and_animations();
}

#[test]
fn native_chat_tracks_layout_draft_and_authorization_only_in_telegram() {
    let window = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
    slint::platform::set_platform(Box::new(TestPlatform(window.clone()))).unwrap();
    let ui = App::new().unwrap();
    let states = Rc::new(RefCell::new(Vec::<ChatEditorState>::new()));
    ui.on_native_chat_input({ let states = states.clone(); move |state| states.borrow_mut().push(state) });
    ui.set_mobile(true);
    ui.set_authorized(true);
    ui.set_chat_open(true);
    ui.show().unwrap();
    window.set_size(PhysicalSize::new(375, 667));
    update(&window);
    assert!(!states.borrow().last().unwrap().visible, "ordinary mobile web retains Slint input");
    ui.set_telegram(true);
    ui.set_chat_draft("hello".into());
    update(&window);
    let before = states.borrow().last().unwrap().clone();
    assert!(before.visible);
    assert_eq!(before.text, "hello");
    assert!(before.width > 250. && before.height > 0.);
    assert!(before.left >= 0. && before.top + before.height <= 667.);
    window.set_size(PhysicalSize::new(375, 420));
    update(&window);
    let after = states.borrow().last().unwrap().clone();
    assert!(after.visible);
    assert!(after.top < before.top, "input follows chat when the keyboard resizes the viewport");
    assert!(after.top + after.height <= 420.);
    let position = LogicalPosition::new(351., 20.);
    window.window().dispatch_event(WindowEvent::PointerPressed { position, button: PointerEventButton::Left });
    window.window().dispatch_event(WindowEvent::PointerReleased { position, button: PointerEventButton::Left });
    update(&window);
    assert!(!states.borrow().last().unwrap().visible, "FAQ above chat must cover the HTML input too");
    // The exposed left edge of chat raises it above FAQ again.
    ui.invoke_activate_window_at(1.5, 100.);
    update(&window);
    assert!(states.borrow().last().unwrap().visible);
    ui.set_authorized(false);
    update(&window);
    assert!(!states.borrow().last().unwrap().visible, "logout removes the editable HTML overlay");
}
