'use strict';

// Opens the userscript, which makes Tampermonkey show its installation page.
// When Tampermonkey is done, it goes one page back in the same tab. That
// returns the visitor to this page, which then continues to VRChat. It does
// the same after Cancel, and this page cannot tell the difference.
(() => {
    const TARGET = 'https://vrchat.com/home';
    const MESSAGES = {
        ja: {
            status: 'Tampermonkeyのインストール画面を開いています…',
            opening: 'VRChatを開いています…',
            install: 'インストール',
            open: 'VRChatを開く',
            hint: 'Tampermonkeyが必要です。Opera・Opera GX・Chrome・Edgeでは、拡張機能ページにあるTampermonkeyの「詳細」で「ユーザー スクリプトを許可する」もオンにしてください。',
            unofficial: '非公式のコミュニティプロジェクトです。VRChat Inc.とは関係ありません。',
        },
        zh: {
            status: '正在打开 Tampermonkey 安装页面…',
            opening: '正在打开 VRChat…',
            install: '安装',
            open: '打开 VRChat',
            hint: '需要先安装 Tampermonkey。在 Opera、Opera GX、Chrome 和 Edge 中，还需在扩展程序页面的 Tampermonkey“详情”中开启“允许用户脚本”。',
            unofficial: '非官方社区项目，与 VRChat Inc. 无关。',
        },
        ru: {
            status: 'Открывается страница установки Tampermonkey…',
            opening: 'Открывается VRChat…',
            install: 'Установить',
            open: 'Открыть VRChat',
            hint: 'Требуется Tampermonkey. В Opera, Opera GX, Chrome и Edge также включите «Разрешить пользовательские скрипты» в сведениях о Tampermonkey на странице расширений.',
            unofficial: 'Неофициальный проект сообщества, не связанный с VRChat Inc.',
        },
    };

    // Same rule as the userscript: the first preferred language it knows.
    const language = (navigator.languages || [])
        .map(value => value.toLowerCase().split('-')[0])
        .find(value => value === 'en' || Object.hasOwn(MESSAGES, value));
    const messages = MESSAGES[language];
    if (messages) {
        document.documentElement.lang = language;
        for (const id of ['status', 'install', 'open', 'hint', 'unofficial']) {
            document.getElementById(id).textContent = messages[id];
        }
    }

    let started = false;

    function openVRChat() {
        started = false;
        document.getElementById('status').textContent = messages?.opening || 'Opening VRChat…';
        location.replace(TARGET);
    }

    addEventListener('pageshow', event => {
        const [navigation] = performance.getEntriesByType('navigation');
        if (event.persisted || navigation?.type === 'back_forward') {
            openVRChat();
            return;
        }
        // Wait until the page has finished loading. Otherwise the browser
        // replaces this page in the tab's history and cannot come back to it.
        setTimeout(() => {
            started = true;
            location.assign(document.getElementById('install').href);
        }, 300);
    });

    // Some browsers show the installation page in a tab of its own.
    document.addEventListener('visibilitychange', () => {
        if (started && document.visibilityState === 'visible') openVRChat();
    });
})();
