<?php
declare(strict_types=1);

require_once __DIR__ . '/common.php';

function api_probe_eve_services(): array {
    $handles = [];
    $multi = curl_multi_init();
    // A small public ESI resource checks API availability independently of Tranquility.
    foreach ([
        'esi' => 'https://esi.evetech.net/latest/universe/categories/',
        'eve' => 'https://esi.evetech.net/latest/status/',
    ] as $key => $url) {
        $handle = curl_init($url);
        curl_setopt_array($handle, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT_MS => 1000,
            CURLOPT_TIMEOUT_MS => 2000,
            CURLOPT_USERAGENT => 'LMeve-2 status monitor',
        ]);
        curl_multi_add_handle($multi, $handle);
        $handles[$key] = $handle;
    }

    do {
        $running = 0;
        $code = curl_multi_exec($multi, $running);
        if ($running > 0 && $code === CURLM_OK && curl_multi_select($multi, 0.1) === -1) usleep(10000);
    } while ($running > 0 && $code === CURLM_OK);

    $answers = [];
    foreach ($handles as $key => $handle) {
        $answers[$key] = [
            'http' => (int)curl_getinfo($handle, CURLINFO_RESPONSE_CODE),
            'json' => json_decode((string)curl_multi_getcontent($handle), true),
        ];
        curl_multi_remove_handle($multi, $handle);
        curl_close($handle);
    }
    curl_multi_close($multi);

    $esi = $answers['esi'];
    $eve = $answers['eve'];
    $eveKnown = $eve['http'] === 200 && isset($eve['json']['players'], $eve['json']['server_version']);
    return [
        'esi' => $esi['http'] === 200 && is_array($esi['json']) ? 'online' : 'offline',
        'eve' => $eveKnown && empty($eve['json']['vip']) ? 'online' : 'unknown',
        'players' => $eveKnown ? (int)$eve['json']['players'] : null,
        'checkedAt' => gmdate('c'),
    ];
}

function api_eve_service_status(): array {
    $directory = api_storage_dir();
    $file = $directory !== null ? $directory . '/eve-service-status.json' : null;
    $cached = $file && is_file($file) ? json_decode((string)@file_get_contents($file), true) : null;
    if (is_array($cached) && isset($cached['checkedAt']) && time() - strtotime($cached['checkedAt']) < 45) {
        return $cached;
    }

    $status = api_probe_eve_services();
    if ($file) @file_put_contents($file, json_encode($status), LOCK_EX);
    return $status;
}
