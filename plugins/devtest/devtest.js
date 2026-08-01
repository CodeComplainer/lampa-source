function startPlugin() {
    if (window.plugin_devtest_ready) return

    window.plugin_devtest_ready = true

    console.log('DevTest', 'plugin started, app version:', Lampa.Manifest.app_version)

    function add() {
        let item = $(`
            <li class="menu__item selector" data-action="devtest">
                <div class="menu__ico">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/>
                    </svg>
                </div>
                <div class="menu__text">DevTest</div>
            </li>
        `)

        item.on('hover:enter', () => {
            Lampa.Noty.show('DevTest: плагин работает!')
        })

        $('.menu .menu__list').eq(0).append(item)

        console.log('DevTest', 'menu item added')
    }

    if (window.appready) add()
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type == 'ready') add()
        })
    }
}

if (!window.plugin_devtest_ready) startPlugin()

