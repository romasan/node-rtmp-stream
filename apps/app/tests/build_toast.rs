use std::{cell::Cell, rc::Rc, time::Duration};
use slint::{ComponentHandle, LogicalPosition, PhysicalSize, platform::{Platform, PlatformError, PointerEventButton, WindowAdapter, WindowEvent, software_renderer::{MinimalSoftwareWindow, RepaintBufferType}}};

slint::include_modules!();

struct TestPlatform {
    window: Rc<MinimalSoftwareWindow>,
    now: Rc<Cell<u64>>,
}
impl Platform for TestPlatform {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> {
        Ok(self.window.clone())
    }
    fn duration_since_start(&self) -> Duration {
        Duration::from_millis(self.now.get())
    }
}

fn click_faq(window: &MinimalSoftwareWindow, width: u32) {
    let position = LogicalPosition::new(width as f32 - 24., 20.);
    window.window().dispatch_event(WindowEvent::PointerPressed { position, button: PointerEventButton::Left });
    window.window().dispatch_event(WindowEvent::PointerReleased { position, button: PointerEventButton::Left });
    slint::platform::update_timers_and_animations();
}

#[test]
fn every_tenth_faq_activation_shows_the_build_for_two_seconds() {
    let window = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
    let now = Rc::new(Cell::new(0));
    slint::platform::set_platform(Box::new(TestPlatform { window: window.clone(), now: now.clone() })).unwrap();
    let ui = App::new().unwrap();
    ui.set_build_commit(env!("PIXELBATTLE_BUILD_COMMIT").into());
    assert_eq!(ui.get_build_commit(), env!("PIXELBATTLE_BUILD_COMMIT"));
    ui.show().unwrap();
    for (width, height, telegram) in [(1280, 800, false), (375, 667, true)] {
        ui.set_telegram(telegram);
        ui.set_mobile(telegram);
        window.set_size(PhysicalSize::new(width, height));
        window.draw_if_needed(|renderer| {
            let mut pixels = vec![slint::Rgb8Pixel::default(); (width * height) as usize];
            renderer.render(&mut pixels, width as usize);
        });
        for _ in 0..9 {
            click_faq(&window, width);
            assert!(!ui.get_build_toast_visible());
        }
        click_faq(&window, width);
        assert!(ui.get_build_toast_visible(), "the tenth click reveals the version");
        now.set(now.get() + 1999);
        slint::platform::update_timers_and_animations();
        assert!(ui.get_build_toast_visible());
        // Another ten taps restart the duration while a toast is already visible.
        for _ in 0..10 { click_faq(&window, width); }
        now.set(now.get() + 1);
        slint::platform::update_timers_and_animations();
        assert!(ui.get_build_toast_visible());
        now.set(now.get() + 2000);
        slint::platform::update_timers_and_animations();
        assert!(!ui.get_build_toast_visible(), "the toast disappears automatically");
    }
}
