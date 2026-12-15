use std::rc::Rc;
use slint::{ComponentHandle, PhysicalSize, platform::{Platform, PlatformError, WindowAdapter, software_renderer::{MinimalSoftwareWindow, RepaintBufferType}}};

mod app { slint::include_modules!(); }

slint::slint! {
    import "../../../assets/fonts/CustomFont.ttf";
    import "../../../assets/fonts/NotoSansJP.ttf";
    import { PlayerRow, StatisticsContent } from "../ui/player-windows.slint";
    export component StatisticsPreview inherits Window {
        in property <string> name;
        in property <string> status;
        out property <length> name-height: reference.preferred-height;
        out property <length> content-height: content.content-height;
        content := StatisticsContent {
            x: 0px; y: 0px;
            width: parent.width;
            height: self.content-height;
            status: root.status;
            total: "742 286";
            online: 1;
            leaders: [{place: "3", name: root.name, area: "twitch", count: "66 217"}];
            players: [{place: "", name: root.name, area: "twitch", count: ""}];
        }
        reference := Text {
            x: 40px; y: 330px;
            text: root.name;
            font-family: "Custom Font ttf 12h 1.0";
            font-size: 16px;
            color: black;
        }
    }
}

struct TestPlatform(Rc<MinimalSoftwareWindow>);
impl Platform for TestPlatform {
    fn create_window_adapter(&self) -> Result<Rc<dyn WindowAdapter>, PlatformError> { Ok(self.0.clone()) }
}

fn render(ui: &StatisticsPreview, window: &MinimalSoftwareWindow, width: u32) -> Vec<u8> {
    window.set_size(PhysicalSize::new(width, 400));
    slint::platform::update_timers_and_animations();
    window.request_redraw();
    let mut pixels = vec![slint::Rgb8Pixel::default(); (width * 400) as usize];
    window.draw_if_needed(|renderer| { renderer.render(&mut pixels, width as usize); });
    let pixels: Vec<u8> = pixels.iter().flat_map(|p| [p.r, p.g, p.b]).collect();
    if std::env::var_os("PIXELBATTLE_TEST_SCREENSHOTS").is_some() {
        let label = if ui.get_status().is_empty() { if ui.get_name().is_empty() { "empty" } else { "name" } } else { "loading" };
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../target/statistics-{label}-{width}.png"));
        let mut encoder = png::Encoder::new(std::fs::File::create(path).unwrap(), width, 400);
        encoder.set_color(png::ColorType::Rgb);
        encoder.write_header().unwrap().write_image_data(&pixels).unwrap();
    }
    pixels
}

#[test]
fn rating_renders_names_and_reserves_enough_window_height_for_loading() {
    let window = MinimalSoftwareWindow::new(RepaintBufferType::NewBuffer);
    slint::platform::set_platform(Box::new(TestPlatform(window.clone()))).unwrap();
    let ui = StatisticsPreview::new().unwrap();
    ui.show().unwrap();
    for width in [320, 280] {
        ui.set_name("".into());
        let empty = render(&ui, &window, width);
        ui.set_name("ただ乗りする人".into());
        let named = render(&ui, &window, width);
        let ink = |pixels: &[u8]| pixels.chunks_exact(3).filter(|p| p.iter().all(|c| *c < 128)).count();
        let reference_ink = ink(&named[(330 * width * 3) as usize..]);
        let name_ink = ink(&named[..(330 * width * 3) as usize]) - ink(&empty[..(330 * width * 3) as usize]);
        assert!(name_ink >= 2 * reference_ink, "Both lists must draw every glyph: {name_ink} pixels vs reference {reference_ink}, name height {}", ui.get_name_height());
    }
    ui.hide().unwrap();
    let ui = app::App::new().unwrap();
    ui.set_stats("Загрузка…".into());
    ui.show().unwrap();
    for (width, height, mobile, top, left) in [(1000, 800, false, 55., 650.), (375, 667, true, 40., 1.)] {
        window.set_size(PhysicalSize::new(width, height));
        ui.set_mobile(mobile);
        let draw = || {
            slint::platform::update_timers_and_animations();
            window.request_redraw();
            window.draw_if_needed(|renderer| {
                let mut pixels = vec![slint::Rgb8Pixel::default(); (width * height) as usize];
                renderer.render(&mut pixels, width as usize);
            });
        };
        draw();
        let position = slint::LogicalPosition::new(width as f32 - 108., 20.);
        for event in [slint::platform::WindowEvent::PointerPressed { position, button: slint::platform::PointerEventButton::Left }, slint::platform::WindowEvent::PointerReleased { position, button: slint::platform::PointerEventButton::Left }] {
            window.window().dispatch_event(event);
        }
        draw();
        // Header 38 + bottom frame 10 + content padding 24 + a 16 px status line.
        assert!(!ui.invoke_field_area(left + 30., top + 85.), "loading window must fit the complete status line on mobile={mobile}");
        for event in [slint::platform::WindowEvent::PointerPressed { position, button: slint::platform::PointerEventButton::Left }, slint::platform::WindowEvent::PointerReleased { position, button: slint::platform::PointerEventButton::Left }] {
            window.window().dispatch_event(event);
        }
    }
}
