use i_slint_core::styled_text::StyledText;
use std::{cell::RefCell, rc::Rc};
use slint::{ComponentHandle, LogicalPosition, PhysicalSize, platform::{Platform, PlatformError, WindowAdapter, WindowEvent, PointerEventButton, software_renderer::{MinimalSoftwareWindow, RepaintBufferType}}};

slint::include_modules!();

struct TestPlatform(Rc<MinimalSoftwareWindow>);
impl Platform for TestPlatform {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> {
        Ok(self.0.clone())
    }
}

fn render(window: &MinimalSoftwareWindow, width: u32, height: u32) -> Vec<slint::Rgb8Pixel> {
    window.request_redraw();
    let mut pixels = vec![slint::Rgb8Pixel::default(); (width * height) as usize];
    window.draw_if_needed(|renderer| { renderer.render(&mut pixels, width as usize); });
    pixels
}

#[test]
fn finish_banner_blocks_field_gestures_and_highlights_only_the_hovered_link() {
    let window = MinimalSoftwareWindow::new(RepaintBufferType::ReusedBuffer);
    slint::platform::set_platform(Box::new(TestPlatform(window.clone()))).unwrap();
    let ui = App::new().unwrap();
    ui.set_finish_message(StyledText::parse_interpolated::<StyledText>(
        "Сезон окончен. [тут](https://example.com/one) или [тут](https://example.com/two)", &[],
    ).unwrap().with_link_hover_color(slint::Color::from_rgb_u8(152, 226, 255)));
    ui.set_finished(true);
    ui.show().unwrap();
    for (width, height, mobile) in [(1280, 800, false), (375, 667, true)] {
        window.set_size(PhysicalSize::new(width, height));
        ui.set_mobile(mobile);
        render(&window, width, height);
        assert!(!ui.invoke_field_area(width as f32 / 2., 55.), "banner padding blocks field gestures");
        assert!(!ui.invoke_field_area(width as f32 / 2., 80.), "banner text blocks field gestures");
        assert!(ui.invoke_field_area(width as f32 / 2., height as f32 - 100.), "uncovered field stays interactive");
        ui.set_finished(false);
        assert!(ui.invoke_field_area(width as f32 / 2., 80.), "hidden banner does not block the field");
        ui.set_finished(true);
    }

    window.set_size(PhysicalSize::new(1280, 800));
    ui.set_mobile(false);
    let clicked = Rc::new(RefCell::new(Vec::new()));
    let events = clicked.clone();
    ui.on_finish_link(move |url| events.borrow_mut().push(url.to_string()));
    let initial = render(&window, 1280, 800);
    let is_hover = |p: &slint::Rgb8Pixel| (p.r, p.g, p.b) == (152, 226, 255);
    assert!(!initial.iter().any(is_hover));
    let mut hovered = None;
    'scan: for y in (60..270).step_by(8) {
        for x in (330..950).step_by(8) {
            let position = LogicalPosition::new(x as f32, y as f32);
            clicked.borrow_mut().clear();
            window.window().dispatch_event(WindowEvent::PointerPressed { position, button: PointerEventButton::Left });
            window.window().dispatch_event(WindowEvent::PointerReleased { position, button: PointerEventButton::Left });
            if !clicked.borrow().is_empty() {
                window.window().dispatch_event(WindowEvent::PointerMoved { position });
                let pixels = render(&window, 1280, 800);
                assert!(pixels.iter().any(is_hover), "hovering a link uses the React hover color");
                hovered = Some((x, y));
                let white_before = initial.iter().filter(|p| (p.r, p.g, p.b) == (255, 255, 255)).count();
                let white_after = pixels.iter().filter(|p| (p.r, p.g, p.b) == (255, 255, 255)).count();
                assert!(white_after > white_before / 2, "other text and links remain white");
                break 'scan;
            }
        }
    }
    assert!(hovered.is_some(), "hovering a link uses the React hover color");
    window.window().dispatch_event(WindowEvent::PointerExited);
    assert!(!render(&window, 1280, 800).iter().any(is_hover), "leaving the banner clears hover");
}
