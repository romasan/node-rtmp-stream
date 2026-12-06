use std::{cell::RefCell, rc::Rc};
use slint::{ComponentHandle, LogicalPosition, PhysicalSize, platform::{Platform, PlatformError, PointerEventButton, WindowAdapter, WindowEvent, software_renderer::{MinimalSoftwareWindow, RepaintBufferType}}};

slint::include_modules!();

struct TestPlatform(Rc<MinimalSoftwareWindow>);
impl Platform for TestPlatform {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> {
        Ok(self.0.clone())
    }
}

fn click(window: &MinimalSoftwareWindow, x: f32, y: f32) {
    let position = LogicalPosition::new(x, y);
    window.window().dispatch_event(WindowEvent::PointerPressed { position, button: PointerEventButton::Left });
    window.window().dispatch_event(WindowEvent::PointerReleased { position, button: PointerEventButton::Left });
}

fn key(window: &MinimalSoftwareWindow, text: slint::SharedString) {
    window.window().dispatch_event(WindowEvent::KeyPressed { text: text.clone() });
    window.window().dispatch_event(WindowEvent::KeyReleased { text });
}

#[test]
fn replay_controls_select_speed_and_units_at_desktop_and_mobile_sizes() {
    let window = MinimalSoftwareWindow::new(RepaintBufferType::ReusedBuffer);
    slint::platform::set_platform(Box::new(TestPlatform(window.clone()))).unwrap();
    let ui = App::new().unwrap();
    ui.set_replay(true);
    ui.set_replay_loaded(true);
    ui.set_replay_position("125 000 / 742 439".into());
    ui.set_replay_progress(0.168);
    ui.set_seasons(slint::ModelRc::new(slint::VecModel::from(vec![SeasonOption { label: "Сезон 2026".into(), group: 0 }])));
    ui.set_replay_season(0);
    let rates = Rc::new(RefCell::new(Vec::new()));
    ui.on_speed({
        let rates = rates.clone();
        let weak = ui.as_weak();
        move |rate| {
            rates.borrow_mut().push(rate);
            weak.unwrap().set_replay_speed(format!("{}×", rate.to_string().replace('.', ",")).into());
        }
    });
    let units = Rc::new(RefCell::new(0));
    ui.on_toggle_replay_position({ let units = units.clone(); move || { *units.borrow_mut() += 1; } });
    ui.show().unwrap();
    for (width, height) in [(1280, 800), (600, 700), (375, 667), (320, 568)] {
        window.set_size(PhysicalSize::new(width, height));
        ui.set_mobile(width < 600);
        ui.set_replay_speed("1×".into());
        window.draw_if_needed(|renderer| {
            let mut pixels = vec![slint::Rgb8Pixel::default(); (width * height) as usize];
            renderer.render(&mut pixels, width as usize);
            if std::env::var_os("PIXELBATTLE_TEST_SCREENSHOTS").is_some() {
                let file = std::fs::File::create(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../target/timelapse-{width}.png"))).unwrap();
                let mut encoder = png::Encoder::new(file, width, height);
                encoder.set_color(png::ColorType::Rgb);
                encoder.write_header().unwrap().write_image_data(&pixels.iter().flat_map(|p| [p.r, p.g, p.b]).collect::<Vec<_>>()).unwrap();
            }
        });
        // Both layouts keep the speed controls at the same offset from the panel top.
        let top = height as f32 - if width < 600 { 135. } else { 99. };
        click(&window, 179., top + 65.);
        assert_eq!(rates.borrow().last(), Some(&2.));
        assert!(!ui.invoke_replay_key(), "Space belongs to a focused control");
        ui.set_replay_speed("16×".into());
        let count = rates.borrow().len();
        click(&window, 179., top + 65.);
        assert_eq!(rates.borrow().len(), count, "maximum speed disables plus");
        assert!(!ui.invoke_replay_key(), "disabling a focused speed button must not redirect Space to playback");
        ui.set_replay_speed("0,05×".into());
        click(&window, 68., top + 65.);
        assert_eq!(rates.borrow().last(), Some(&0.01));
        let count = rates.borrow().len();
        click(&window, 68., top + 65.);
        assert_eq!(rates.borrow().len(), count, "minimum speed disables minus");
        // A selected preset updates the same rate used by the step buttons.
        click(&window, 118., top + 65.);
        assert!(!ui.invoke_replay_key());
        key(&window, slint::platform::Key::End.into());
        key(&window, slint::platform::Key::Return.into());
        assert_eq!(rates.borrow().last(), Some(&16.));
        let (counter_x, counter_y) = if width < 600 { (50., top + 104.) } else { (240., top + 65.) };
        let before = *units.borrow();
        click(&window, counter_x, counter_y);
        assert_eq!(*units.borrow(), before + 1);
        // A second click restores pixel counts.
        click(&window, counter_x, counter_y);
        assert_eq!(*units.borrow(), before + 2);
    }
}
