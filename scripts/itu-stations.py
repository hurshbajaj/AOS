import json
import os
import subprocess
import sys
import tempfile
import urllib.request

BASE = "https://www.itu.int/sns"
SHELVES = ("ific10", "ific91", "ific9", "ific8", "ific7", "ific6")


def circular(number, into):
    archive = os.path.join(into, f"ific{number}.zip")
    last = None
    for shelf in SHELVES:
        try:
            urllib.request.urlretrieve(f"{BASE}/{shelf}/ific{number}.zip", archive)
            break
        except Exception as error:
            last = error
    else:
        raise last
    subprocess.run(["unzip", "-oq", archive, "-d", into], check=True)
    os.remove(archive)
    return os.path.join(into, f"ific{number}.mdb")


def read(path, number):
    from access_parser import AccessParser

    db = AccessParser(path)
    stations = db.parse_table("e_stn")
    antennas = db.parse_table("e_ant")
    notices = db.parse_table("notice")

    where = {}
    for at in range(len(notices["ntc_id"])):
        where[notices["ntc_id"][at]] = notices["adm"][at]

    dish = {}
    for at in range(len(antennas["ntc_id"])):
        size = antennas["ant_diam"][at]
        if size:
            held = dish.get(antennas["ntc_id"][at])
            dish[antennas["ntc_id"][at]] = max(size, held) if held else size

    out = []
    for at in range(len(stations["ntc_id"])):
        name = stations["stn_name"][at]
        lat = stations["lat_dec"][at]
        lon = stations["long_dec"][at]
        if not name or lat is None or lon is None:
            continue
        notice = stations["ntc_id"][at]
        out.append(
            {
                "name": str(name).strip(),
                "adm": (where.get(notice) or "").strip() or None,
                "lat": round(float(lat), 4),
                "lon": round(float(lon), 4),
                "altKm": round((stations["ant_alt"][at] or 0) / 1000, 4),
                "mask": stations["elev_min"][at],
                "dishM": dish.get(notice),
                "sat": (stations["sat_name"][at] or "").strip() or None,
                "circular": number,
            }
        )
    return out


def fold(rows):
    held = {}
    for row in rows:
        key = (row["name"].upper(), round(row["lat"], 3), round(row["lon"], 3))
        kept = held.get(key)
        if not kept:
            held[key] = dict(row, networks=[row.pop("sat")] if row.get("sat") else [])
            held[key].pop("sat", None)
            continue
        kept["circular"] = max(kept["circular"], row["circular"])
        if row.get("sat") and row["sat"] not in kept["networks"]:
            kept["networks"].append(row["sat"])
        if row["dishM"] and (not kept["dishM"] or row["dishM"] > kept["dishM"]):
            kept["dishM"] = row["dishM"]
        if row["mask"] is not None and kept["mask"] is None:
            kept["mask"] = row["mask"]
        if row["altKm"] and not kept["altKm"]:
            kept["altKm"] = row["altKm"]
    return sorted(held.values(), key=lambda one: one["name"])


def main():
    first, last = int(sys.argv[1]), int(sys.argv[2])
    rows = []
    with tempfile.TemporaryDirectory() as into:
        for number in range(first, last + 1):
            try:
                path = circular(number, into)
            except Exception as error:
                print(f"  {number} unreachable: {error}", file=sys.stderr)
                continue
            try:
                found = read(path, number)
                rows.extend(found)
                print(f"  {number}: {len(found)} stations, {len(rows)} so far", file=sys.stderr)
            except Exception as error:
                print(f"  {number} unreadable: {error}", file=sys.stderr)
            finally:
                os.remove(path)

    folded = fold(rows)
    print(f"{len(rows)} records, {len(folded)} distinct sites", file=sys.stderr)
    json.dump({"source": "ITU BR IFIC space circulars", "circulars": [first, last], "stations": folded}, sys.stdout, indent=1)


main()
