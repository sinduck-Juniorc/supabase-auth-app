"""Convert audited KNPS trail feature IDs to reusable EcoTrekking route records."""
import argparse
from io import BytesIO
import json
import math
from pathlib import Path
from zipfile import ZipFile

import shapefile
from pyproj import CRS, Transformer


def distance_m(a, b):
    latitude = math.radians((a[1] + b[1]) / 2)
    return 111195 * math.hypot((a[0] - b[0]) * math.cos(latitude), a[1] - b[1])


def read_trails(filename):
    with ZipFile(filename) as archive:
        def member(extension):
            names = [name for name in archive.namelist() if name.lower().endswith(extension)]
            if len(names) != 1:
                raise ValueError(f"Expected one {extension} in {filename}")
            return archive.read(names[0])

        crs = CRS.from_wkt(member(".prj").decode())
        convert = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
        reader = shapefile.Reader(shp=BytesIO(member(".shp")), dbf=BytesIO(member(".dbf")),
                                  encoding="cp949")
        features = {}
        for row in reader.iterShapeRecords():
            attrs = row.record.as_dict()
            if attrs["시설명"] != "탐방로":
                continue
            ends = [*row.shape.parts, len(row.shape.points)]
            parts = [list(map(lambda point: convert.transform(*point), row.shape.points[a:b]))
                     for a, b in zip(ends, ends[1:])]
            features[attrs["ID_CD"]] = parts
        return features


def feature_line(parts):
    points = []
    for part in parts:
        if points:
            # The same junction is sometimes duplicated at sub-decimetre precision.
            if distance_m(points[-1], part[0]) > 0.1:
                raise ValueError("Unverified join between parts of a source feature")
            points.extend(part[1:])
        else:
            points.extend(part)
    return points


def route_points(features, legs):
    points = []
    for leg in legs:
        line = feature_line(features[leg["feature"]])
        start = leg.get("first", 0)
        end = leg.get("last", len(line) - 1)
        if not 0 <= start < len(line) or not 0 <= end < len(line):
            raise ValueError(f"Source index outside feature: {leg}")
        direction = 1 if start <= end else -1
        selected = [line[i] for i in range(start, end + direction, direction)]
        if points:
            if points[-1] != selected[0]:
                raise ValueError(f"Unverified junction at feature {leg['feature']}")
            points.extend(selected[1:])
        else:
            points.extend(selected)
    return points


def build_routes(features, specs):
    for entry in specs:
        route = {key: value for key, value in entry.items() if key != "legs"}
        legs = entry.get("legs")
        if legs:
            points = route_points(features, legs)
            if len(points) < 2:
                raise ValueError(f"Route without vertices: {route['id']}")
            if route.get("kind") in {"loop", "outAndBack"} and points[0] != points[-1]:
                raise ValueError(f"Return path does not close: {route['id']}")
            route["points"] = [[round(value, 7) for value in vertex] for vertex in points]
            route["sourceFeatures"] = list(dict.fromkeys(leg["feature"] for leg in legs))
            for stop in route["stops"]:
                if stop.get("pointIndex") == "last":
                    stop["pointIndex"] = len(points) - 1
                if not 0 <= stop["pointIndex"] < len(points):
                    raise ValueError(f"Stop index outside route: {route['id']}")
        yield route


def write_asset(target, asset):
    data = dict(asset)
    routes = data.pop("previews")
    places = data.pop("places")
    entries = []
    for route in routes:
        attrs = dict(route)
        points = attrs.pop("points", None)
        text = json.dumps(attrs, ensure_ascii=False, indent=2)
        if points:
            text = text[:-2] + ',\n  "points": ' + json.dumps(points, separators=(",", ":")) + "\n}"
        entries.append(text)
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))[:-1]
    text += ',\n"places": ' + json.dumps(places, ensure_ascii=False, indent=2)
    text += ',\n"previews": [\n' + ',\n'.join(entries) + '\n]}\n'
    target.write_text(text, encoding="utf-8", newline="\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source_zip", type=Path)
    parser.add_argument("recipe", type=Path)
    parser.add_argument("base_asset", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.output.resolve() in {p.resolve() for p in (args.source_zip, args.recipe, args.base_asset)}:
        parser.error("Write to a separate output path")
    recipe = json.loads(args.recipe.read_text(encoding="utf-8"))
    asset = json.loads(args.base_asset.read_text(encoding="utf-8"))
    asset["places"].update(recipe["places"])
    for route in asset["previews"]:
        route.update(recipe.get("existing", {}).get(route["id"], {}))
    additions = list(build_routes(read_trails(args.source_zip), recipe["previews"]))
    new_ids = {route["id"] for route in additions}
    if len(new_ids) != len(additions):
        parser.error("Duplicate route ID in recipe")
    asset["previews"] = [route for route in asset["previews"] if route["id"] not in new_ids] + additions
    write_asset(args.output, asset)


if __name__ == "__main__":
    main()
