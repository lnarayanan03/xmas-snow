# Two plain windows for the headless test.
import gi
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk
for title, (w, h) in [('Editor', (900, 560)), ('Terminal', (700, 420))]:
    win = Gtk.Window(title=title)
    win.set_default_size(w, h)
    win.add(Gtk.Label(label=title))
    win.connect('destroy', Gtk.main_quit)
    win.show_all()
Gtk.main()
