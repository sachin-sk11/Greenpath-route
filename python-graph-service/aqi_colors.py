"""AQI color mapping used in green-route segment responses."""


def aqi_color(aqi):
    if aqi is None:
        return "gray"
    if 0 <= aqi <= 50:
        return "green"
    if 51 <= aqi <= 100:
        return "yellow"
    if 101 <= aqi <= 150:
        return "orange"
    if 151 <= aqi <= 300:
        return "red"
    if 301 <= aqi <= 10_000:
        return "maroon"
    return "gray"
