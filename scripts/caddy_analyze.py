#!/usr/bin/env python3
"""
Parse Caddy JSON access log and produce traffic analytics.
Usage: python3 caddy_analyze.py --days 7 --log-path /var/log/caddy/hhoyu.log
Output: JSON on stdout
"""
import json
import sys
import argparse
from datetime import datetime, timezone, timedelta
from collections import defaultdict

STATIC_EXTS = {'.js', '.css', '.png', '.jpg', '.jpeg', '.webp', '.svg', '.ico',
               '.woff2', '.woff', '.mp4', '.webm', '.mp3', '.json', '.br', '.gz',
               '.txt', '.map', '.ttf', '.eot', '.otf', '.wasm', '.mjs', '.pdf'}

BOT_URIS = {'wp-', '.env', 'install.php', 'zblog', 'xmlrpc', 'adminer',
            'phpmyadmin', 'geoserver', '.git', 'config', 'backup', 'shell',
            'phpinfo', '.aspx', 'actuator', 'swagger', 'debug', 'console',
            'SDK', 'HNAP1', 'cgi-bin', '.well-known/security.txt'}

BOT_UAS = {'censys', 'nmap', 'zgrab', 'masscan', 'gobuster', 'dirbuster',
           'nikto', 'sqlmap', 'acunetix', 'nessus', 'qualys', 'burp',
           'Hello from Palo Alto Networks'}

def is_bot(entry):
    """Check if this log entry is a bot/crawler/scan."""
    req = entry.get('request', {})
    uri = req.get('uri', '')
    ua = req.get('headers', {}).get('User-Agent', [''])[0].lower()

    # Skip static assets
    for ext in STATIC_EXTS:
        if uri.lower().endswith(ext):
            return True

    # Skip bot paths
    uri_lower = uri.lower()
    for bot in BOT_URIS:
        if bot in uri_lower:
            return True

    # Skip bot user agents
    for bot in BOT_UAS:
        if bot.lower() in ua:
            return True

    # Skip requests without User-Agent
    if not ua or ua == '-':
        return True

    return False

def parse_log(log_path, days):
    """Parse log file, return traffic stats."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    daily_ips = defaultdict(set)
    page_views = defaultdict(int)
    total_requests = 0
    total_page_views = 0
    total_api_requests = 0
    all_ips = set()

    try:
        with open(log_path, 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    entry = json.loads(line)
                except json.JSONDecodeError:
                    continue

                # Timestamp
                ts = entry.get('ts')
                if not ts:
                    continue
                try:
                    dt = datetime.fromtimestamp(ts, tz=timezone.utc)
                except (ValueError, OSError):
                    continue

                req = entry.get('request', {})
                if not req:
                    continue

                ip = req.get('client_ip') or req.get('remote_ip', '')
                uri = req.get('uri', '')
                status = entry.get('status', 0)
                method = req.get('method', 'GET')

                # Track all IPs ever
                if ip:
                    all_ips.add(ip)

                if is_bot(entry):
                    continue

                # Count API requests separately
                is_api = uri.startswith('/api/')
                if is_api:
                    total_api_requests += 1

                # Only count GET requests as page views (skip POST/PUT/DELETE etc)
                total_requests += 1
                if method == 'GET' and 200 <= status < 400:
                    total_page_views += 1

                # Daily unique IPs
                if dt >= cutoff and ip:
                    date_key = dt.strftime('%m-%d')
                    daily_ips[date_key].add(ip)

                # Page view counts (normalize paths)
                if method == 'GET' and 200 <= status < 400 and uri:
                    page_views[uri] += 1

    except FileNotFoundError:
        pass
    except PermissionError:
        pass

    # Build daily array (last N days, fill zeros)
    daily = []
    for i in range(days - 1, -1, -1):
        d = datetime.now(timezone.utc) - timedelta(days=i)
        key = d.strftime('%m-%d')
        daily.append({
            'date': d.strftime('%m/%d'),
            'ips': len(daily_ips.get(key, set()))
        })

    # Top pages
    top_pages = sorted(
        [{'path': k, 'count': v} for k, v in page_views.items()],
        key=lambda x: x['count'], reverse=True
    )[:15]

    return {
        'daily': daily,
        'totalPageViews': total_page_views,
        'totalRequests': total_requests,
        'totalApiRequests': total_api_requests,
        'topPages': top_pages,
        'allTimeIPs': len(all_ips)
    }

def main():
    parser = argparse.ArgumentParser(description='Parse Caddy JSON access log')
    parser.add_argument('--days', type=int, default=7, help='Number of days to analyze')
    parser.add_argument('--log-path', type=str, required=True, help='Path to Caddy JSON log')
    args = parser.parse_args()

    result = parse_log(args.log_path, args.days)
    print(json.dumps(result, ensure_ascii=False))

if __name__ == '__main__':
    main()
