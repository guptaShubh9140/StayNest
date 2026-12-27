import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getPropertyById } from "../lib/api";
import { useShortlist, toggleShortlist } from "../lib/shortlist";
import PropertyCard from "../components/properties/PropertyCard";

const money = (amount) => Number.isFinite(amount) ? "₹" + amount.toLocaleString("en-IN") : "—";
const startingRent = (property) => property.rooms?.length
  ? Math.min(...property.rooms.map((room) => room.monthlyRent))
  : undefined;

export default function Shortlist() {
  const ids = useShortlist();
  const key = ids.join(",");
  const [result, setResult] = useState({ key: null, properties: [], unavailable: [] });
  const [selected, setSelected] = useState([]);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const currentIds = key ? key.split(",") : [];
    Promise.allSettled(currentIds.map(getPropertyById)).then((responses) => {
      if (!active) return;
      const properties = [];
      const unavailable = [];
      responses.forEach((response, index) => {
        if (response.status === "fulfilled" && response.value.property) {
          properties.push(response.value.property);
        } else {
          unavailable.push(currentIds[index]);
        }
      });
      setResult({ key, properties, unavailable });
    });
    return () => { active = false; };
  }, [key, retry]);

  const loading = result.key !== key;
  const properties = loading ? [] : result.properties;
  const compared = properties.filter((property) => selected.includes(property._id));

  function toggleComparison(id) {
    setSelected((current) => {
      const existing = current.filter((item) => ids.includes(item));
      return existing.includes(id)
        ? existing.filter((item) => item !== id)
        : existing.length < 3 ? [...existing, id] : existing;
    });
  }

  function remove(id) {
    try {
      toggleShortlist(id);
      setSelected((current) => current.filter((item) => item !== id));
      setError("");
    } catch {
      setError("Unable to remove this stay. Check browser storage settings.");
    }
  }

  return (
    <main className="min-h-screen bg-gray-50 px-4 py-10 sm:px-6">
      <div className="mx-auto max-w-7xl">
        <Link to="/properties" className="text-sm font-semibold text-blue-600">← Browse properties</Link>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-gray-950">Saved stays</h1>
        <p className="mt-2 text-gray-600">Keep a shortlist on this browser and compare up to three properties.</p>
        {error && <p role="alert" className="mt-4 text-red-600">{error}</p>}
        {ids.length === 0 ? (
          <section className="mt-8 rounded-2xl border border-dashed border-gray-300 bg-white p-10 text-center">
            <h2 className="text-xl font-semibold">Your shortlist is empty</h2>
            <p className="mt-2 text-gray-600">Tap the heart on a property to save it here.</p>
            <Link to="/properties" className="mt-5 inline-block rounded-xl bg-blue-600 px-5 py-3 font-semibold text-white">Find a stay</Link>
          </section>
        ) : loading ? <p role="status" className="mt-8 text-gray-600">Loading saved stays…</p> : (
          <>
            {result.unavailable.length > 0 && (
              <section className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4">
                <p>{result.unavailable.length} saved {result.unavailable.length === 1 ? "stay could" : "stays could"} not be loaded.</p>
                <button type="button" onClick={() => setRetry((value) => value + 1)} className="mt-2 mr-4 font-semibold text-blue-700">Retry</button>
                {result.unavailable.map((id, index) => (
                  <button key={id} type="button" onClick={() => remove(id)} className="mr-3 text-sm underline">Remove unavailable stay {index + 1}</button>
                ))}
              </section>
            )}
            {compared.length >= 2 && (
              <section className="mt-8 overflow-x-auto rounded-2xl border border-gray-200 bg-white p-5">
                <h2 className="mb-4 text-xl font-bold">Compare stays</h2>
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead><tr><th scope="col" className="p-3">Feature</th>{compared.map((p) => <th scope="col" key={p._id} className="p-3"><Link to={"/properties/" + p._id} className="text-blue-700">{p.name}</Link></th>)}</tr></thead>
                  <tbody>
                    {[
                      ["Monthly rent from", (p) => money(startingRent(p))],
                      ["Location", (p) => [p.address?.area, p.address?.city].filter(Boolean).join(", ")],
                      ["Type", (p) => p.propertyType],
                      ["Gender", (p) => p.gender],
                      ["Available rooms", (p) => p.rooms?.reduce((sum, room) => sum + room.availableRooms, 0) ?? 0],
                      ["Room types", (p) => p.rooms?.map((room) => room.roomType + " · " + money(room.monthlyRent)).join(", ")],
                      ["Amenities", (p) => p.amenities?.join(", ")],
                    ].map(([label, value]) => (
                      <tr key={label} className="border-t border-gray-100"><th scope="row" className="p-3 font-medium text-gray-600">{label}</th>{compared.map((p) => <td key={p._id} className="p-3">{value(p) === "" || value(p) == null ? "—" : value(p)}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            <p className="mt-8 text-sm font-semibold text-gray-600">{compared.length} / 3 selected for comparison</p>
            <div className="mt-4 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
              {properties.map((property) => (
                <div key={property._id} className="flex flex-col gap-3">
                  <label className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white p-3 text-sm font-semibold">
                    <input type="checkbox" checked={selected.includes(property._id)} disabled={compared.length >= 3 && !selected.includes(property._id)} onChange={() => toggleComparison(property._id)} />
                    Compare {property.name}
                  </label>
                  <PropertyCard property={property} />
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </main>
  );
}
