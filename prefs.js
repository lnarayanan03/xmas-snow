// Let It Snow — settings page (Extensions app).
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

function scaleRow(settings, key, title, subtitle, min, max, marks) {
    const row = new Adw.ActionRow({ title, subtitle });
    const scale = new Gtk.Scale({
        orientation: Gtk.Orientation.HORIZONTAL,
        adjustment: new Gtk.Adjustment({ lower: min, upper: max, step_increment: 0.05, page_increment: 0.2 }),
        digits: 2, draw_value: false, hexpand: true, width_request: 260, valign: Gtk.Align.CENTER,
    });
    for (const [v, label] of marks) scale.add_mark(v, Gtk.PositionType.BOTTOM, label);
    settings.bind(key, scale.adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
    row.add_suffix(scale);
    return row;
}

export default class XmasSnowPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const s = this.getSettings();
        const page = new Adw.PreferencesPage({ title: 'Snow', icon_name: 'weather-snow-symbolic' });
        const snow = new Adw.PreferencesGroup({ title: 'Snowflakes' });
        snow.add(scaleRow(s, 'flake-size', 'Size', 'Dust-fine to soft flakes',
            0.6, 2.2, [[0.6, 'Dust'], [1.4, null], [2.2, 'Soft']]));
        snow.add(scaleRow(s, 'fall-speed', 'Speed', 'How fast it drifts down',
            0.4, 2.0, [[0.4, 'Drift'], [1.0, null], [2.0, 'Brisk']]));
        page.add(snow);

        const extras = new Adw.PreferencesGroup({ title: 'Extras' });
        for (const [key, title] of [['panel-trees', 'Trees & lights in top bar'], ['reindeer', 'Reindeer fly over the top bar']]) {
            const row = new Adw.SwitchRow({ title });
            s.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            extras.add(row);
        }
        page.add(extras);
        window.add(page);
        window.set_default_size(560, 420);
    }
}
