<?php
declare(strict_types=1);

// Inputs are corporation-scoped, in UTC event order. Values accrue in ISK cents.
// ESI provides type and quantity, not a job ID on a sale. Allocate the oldest
// eligible lots first, including prior months. Never consume future production.
function industry_report(array $jobs, array $sales, string $month, string $first, ?string $range=null, bool $aggregate=false): array {
    $trend = $products = $pilots = $lots = $next = $matches = $work = [];
    $zero = ['made'=>0,'sold'=>0,'sales'=>0,'cost'=>0,'missingCost'=>0,'projected'=>0,'monthUnsold'=>0,'unpriced'=>0,'units'=>0];
    $length=$range==='1d'?13:($range==='1w'?10:7);
    $start=substr($first,0,$length);
    $month=$range ? substr(gmdate('Y-m-d H'),0,$length) : $month;
    // Collapse the selected interval for totals, retaining earlier lots for FIFO.
    $key=static function($date) use ($range,$first,$length,$aggregate,$month) {
        if ($range && $date<$first) return '0000-00';
        return $aggregate ? $month : substr($date,0,$length);
    };
    $step=$length===13?'hour':($length===10?'day':'month');
    $cursor=new DateTimeImmutable($start.($length===13?':00':($length===7?'-01':'')),new DateTimeZone('UTC'));
    while (($when=substr($cursor->format('Y-m-d H'),0,$length)) <= $month) {
        $trend[$when] = ['month'=>$when] + $zero;
        $cursor=$cursor->modify('+1 '.$step);
    }
    $opening = $zero;
    $excluded = $unknown = $saleIndex = 0;
    $saleCount = count($sales);
    $activity = [1=>'Manufacturing',3=>'Time research',4=>'Material research',5=>'Copying',8=>'Invention',9=>'Reaction',11=>'Reaction'];
    $consume = static function(array $sale) use (&$lots,&$next,&$products,&$trend,&$opening,&$matches,&$excluded,$month,$start,$key) {
        $date = $sale['date'];
        $period = $key($date);
        $type = (int)$sale['type_id'];
        $left = (int)$sale['quantity'];
        if ($period < $start) $bucket =& $opening;
        else $bucket =& $trend[$period];
        while ($left > 0 && isset($next[$type],$lots[$type][$next[$type]])) {
            $lot =& $lots[$type][$next[$type]];
            $take = min($left,$lot['remaining']);
            $value = (int)round($sale['unit_price']*100)*$take;
            $cost = null;
            if ($lot['basis'] !== null) {
                // Allocate rounding residue on the final partial fill.
                $cost = (int)round($lot['basis']*$take/$lot['remaining']);
                $lot['basis'] -= $cost;
                $bucket['cost'] += $cost;
            } else $bucket['missingCost'] += $take;
            $bucket['sold'] += $take;
            $bucket['sales'] += $value;
            $bucket['units'] -= $take;
            if ($lot['price'] === null) $bucket['unpriced'] -= $take;
            else $bucket['projected'] -= $lot['price']*$take;
            if ($period === $lot['month'] && $lot['price'] !== null) $bucket['monthUnsold'] -= $lot['price']*$take;
            if ($period === $month) {
                $products[$type]['sold'] += $take;
                $products[$type]['sales'] += $value;
                $matches[] = ['trade'=>$sale['transaction_id'],'job'=>$lot['job'],'date'=>$date,
                    'type'=>$type,'pilot'=>$lot['pilot'],'division'=>(int)$sale['division'],
                    'quantity'=>$take,'sales'=>$value/100,'profit'=>$cost===null?null:($value-$cost)/100];
            }
            $lot['remaining'] -= $take;
            $left -= $take;
            if ($lot['remaining'] === 0) $next[$type]++;
            unset($lot);
        }
        if ($left > 0 && $period === $month) $excluded += $left;
    };

    foreach ($jobs as $job) {
        $date = $job['delivered'];
        $period = $key($date);
        if ($period > $month) break;
        while ($saleIndex < $saleCount && $sales[$saleIndex]['date'] < $date) $consume($sales[$saleIndex++]);
        $id = (int)$job['installer_id'];
        $pilot = $job['character_name'] ?: 'Pilot '.$id;
        $kind = (int)$job['activity_id'];
        $output = in_array($kind,[1,9,11],true);
        $runs = (int)($job['completed_runs'] ?? $job['runs']);
        $qty = $output ? $runs * (int)$job['units_per_run'] : 0;
        $type = (int)$job['product_type_id'];
        if ($period === $month) {
            $hours = max(0,(int)$job['duration'])/3600;
            $base = $job['hourly_rate'] === null ? null : (int)round($hours*$job['hourly_rate']*100);
            $bonus = $base===null ? null : (int)round($base*((float)$job['multiplier']-1));
            $pilots[$id] = $pilots[$id] ?? ['id'=>$id,'name'=>$pilot,'jobs'=>0,'hours'=>0,
                'units'=>0,'runs'=>0,'base'=>0,'bonus'=>0,'unrated'=>0,'activities'=>[]];
            $p =& $pilots[$id];
            $label = $activity[$kind] ?? 'Industry';
            $p['activities'][$label] = ($p['activities'][$label] ?? 0)+1;
            $p['jobs']++;
            $p['hours'] += $hours;
            $p['units'] += $qty;
            $p['runs'] += $runs;
            $p['base'] += $base ?? 0;
            $p['bonus'] += $bonus ?? 0;
            if ($base===null) $p['unrated']++;
            unset($p);
            $work[] = ['job'=>$job['job_id'],'type'=>$type ?: (int)$job['blueprint_type_id'],
                'pilot'=>$pilot,'date'=>$date,'activity'=>$label,'runs'=>$runs,'quantity'=>$qty,'hours'=>$hours,
                'pay'=>$base===null?null:($base+$bonus)/100];
        }
        if (!$output) continue;
        if (!$type || $qty <= 0) { $unknown++; continue; }
        $products[$type] = $products[$type] ?? ['type'=>$type,'made'=>0,'sold'=>0,'sales'=>0,'remaining'=>0,'projected'=>0];
        if ($period === $month) $products[$type]['made'] += $qty;
        $price = $job['unit_price'] === null ? null : (int)round(100*$job['unit_price']);
        $basis = $job['cost']===null || $job['materials_per_run']===null ? null :
            (int)round(100*($job['cost']+$job['materials_per_run']*$runs));
        $next[$type] = $next[$type] ?? 0;
        $lots[$type][] = ['month'=>$period,'job'=>$job['job_id'],'pilot'=>$pilot,'remaining'=>$qty,'price'=>$price,'basis'=>$basis];
        if ($period < $start) $bucket =& $opening;
        else $bucket =& $trend[$period];
        $bucket['made'] += $qty;
        $bucket['units'] += $qty;
        if ($price === null) $bucket['unpriced'] += $qty;
        else {
            $bucket['projected'] += $price*$qty;
            $bucket['monthUnsold'] += $price*$qty;
        }
        unset($bucket);
    }
    while ($saleIndex < $saleCount && $key($sales[$saleIndex]['date']) <= $month) $consume($sales[$saleIndex++]);
    foreach ($lots as $type=>$list) {
        foreach ($list as $lot) {
            if (!$lot['remaining']) continue;
            $products[$type]['remaining'] += $lot['remaining'];
            if ($lot['price'] === null) $products[$type]['projected'] = null;
            elseif ($products[$type]['projected'] !== null) $products[$type]['projected'] += $lot['remaining']*$lot['price']/100;
        }
        $products[$type]['sales'] /= 100;
        if (!$products[$type]['remaining'] && !$products[$type]['made'] && !$products[$type]['sold']) unset($products[$type]);
    }
    foreach ($trend as &$row) {
        foreach (['units','unpriced','projected'] as $key) {
            $opening[$key] += $row[$key];
            $row[$key] = $opening[$key];
        }
        $row['profit'] = $row['missingCost'] ? null : ($row['sales']-$row['cost'])/100;
        $row['sales'] /= 100;
        $row['cost'] /= 100;
        $row['projected'] /= 100;
        $row['monthUnsold'] /= 100;
    }
    unset($row);
    foreach ($pilots as &$person) {
        $person['base'] /= 100;
        $person['bonus'] /= 100;
    }
    unset($person);
    usort($pilots,static function($a,$b){return $b['hours'] <=> $a['hours'] ?: $b['jobs'] <=> $a['jobs'];});
    return ['trend'=>array_values($trend),'products'=>array_values($products),'pilots'=>$pilots,
        'matches'=>array_reverse($matches),'work'=>array_reverse($work),'excluded'=>$excluded,'unknown'=>$unknown];
}
