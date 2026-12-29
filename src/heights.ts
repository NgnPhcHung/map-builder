// The height of a road along its flat curve: a monotone cubic through the heights of its points. The game has the same.
import { alongOf, lineOf, stepsOf } from './curve.ts'
import type { RoadPoint } from './curve.ts'

// at: metres along the road to each point. slopes: rise per metre at each point. steepest: rise per metre
// bend: the most negative change of the slope per metre, 0 without a hill top
type Profile = { at: number[]; heights: number[]; slopes: number[]; steepest: number; bend: number }

export const heightOf = ([, , height = 0]: RoadPoint): number => height

/** The point with this height. A height 0 is not written. */
export const withHeight = ([x, z]: RoadPoint, height: number): RoadPoint => (height ? [x, z, height] : [x, z])

export const hasHeights = (points: readonly RoadPoint[]): boolean => points.some((point) => heightOf(point) !== 0)

const profiles = new WeakMap<readonly RoadPoint[], Profile>()

/** Calculated once for each points array, as lineOf. */
function profileOf(points: RoadPoint[]): Profile {
  const known = profiles.get(points)
  if (known) return known
  const { samples } = lineOf(points)
  const at = points.length ? [0] : []
  const along = alongOf(samples)
  let sample = 0
  for (let i = 1; i < points.length; i++) at.push(along[(sample += stepsOf(points[i - 1], points[i]))])

  const heights = points.map(heightOf)
  const rises = at.slice(1).map((end, i) => (end - at[i] >= 1e-6 ? (heights[i + 1] - heights[i]) / (end - at[i]) : 0))
  const slopes = heights.map((_, i) => {
    const a = rises[i - 1], b = rises[i]
    if (a === undefined || b === undefined || a * b <= 0) return 0
    const l = at[i] - at[i - 1], r = at[i + 1] - at[i]
    return (3 * (l + r)) / ((2 * r + l) / a + (r + 2 * l) / b)
  })

  // In a part the slope is a parabola in t: it is largest at an end or at its turning point
  let steepest = 0
  let bend = 0
  rises.forEach((rise, i) => {
    const m0 = slopes[i], m1 = slopes[i + 1]
    const square = 3 * (m0 + m1 - 2 * rise), linear = 2 * (3 * rise - 2 * m0 - m1)
    const turn = -linear / (2 * square)
    for (const t of turn > 0 && turn < 1 ? [0, 1, turn] : [0, 1]) steepest = Math.max(steepest, Math.abs((square * t + linear) * t + m0))
    // The change of the slope is a straight line in t: it is lowest at an end
    const length = at[i + 1] - at[i]
    if (length >= 1e-6) bend = Math.min(bend, linear / length, (2 * square + linear) / length)
  })

  const profile = { at, heights, slopes, steepest, bend }
  profiles.set(points, profile)
  return profile
}

/** The metres along the road to each of its points. */
export const pointMetres = (points: RoadPoint[]): readonly number[] => profileOf(points).at

/** The height `at` metres along the road. Before and after it, the height of its end. */
export function heightAt(points: RoadPoint[], metres: number): number {
  const { at, heights, slopes } = profileOf(points)
  if (at.length < 2) return heights[0] ?? 0
  let low = 0
  let high = at.length - 2
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (at[middle] <= metres) low = middle
    else high = middle - 1
  }
  const length = at[low + 1] - at[low]
  const t = length > 0 ? Math.min(Math.max((metres - at[low]) / length, 0), 1) : 0
  return heights[low] * (1 + 2 * t) * (1 - t) ** 2 + slopes[low] * length * t * (1 - t) ** 2 + heights[low + 1] * t ** 2 * (3 - 2 * t) + slopes[low + 1] * length * t ** 2 * (t - 1)
}

/** The steepest slope up or down, as rise per metre. */
export const steepestOf = (points: RoadPoint[]): number => (hasHeights(points) ? profileOf(points).steepest : 0)

// For people: percent, rounded up to 0.1, so a slope over a limit never reads as the limit
const percent = (steepest: number) => Math.ceil(steepest * 1000 - 1e-6) / 10
// km/h at which the ground falls away faster than a bike can. Infinity without a hill top
const takeOff = (bend: number) => (bend < 0 ? Math.sqrt(9.81 / -bend) * 3.6 : Infinity)

/** The steepest slope for people. */
export const percentOf = (points: RoadPoint[]): number => percent(steepestOf(points))

/** The lowest speed in km/h at which a bike leaves the ground on a hill top. Infinity without one. */
export const takeOffOf = (points: RoadPoint[]): number => takeOff(hasHeights(points) ? profileOf(points).bend : 0)

/** `percentOf` and `takeOffOf` for heights taken at the places `at`, one for each metre and one at the end. The jump is from three places 5 m apart. */
export function climbOf(heights: readonly number[], at: readonly number[]): { percent: number; takeOff: number } {
  let steepest = 0
  let bend = 0
  // A last part of almost no length has no slope to speak of
  for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] > 1e-6) steepest = Math.max(steepest, Math.abs(heights[i] - heights[i - 1]) / (at[i] - at[i - 1]))
  for (let i = 5; i + 5 < at.length; i++) if (at[i + 5] - at[i] === 5) bend = Math.min(bend, (heights[i + 5] - 2 * heights[i] + heights[i - 5]) / 25)
  return { percent: percent(steepest), takeOff: takeOff(bend) }
}

/** The parts with a height above 0 at one end or both, in metres along the road. */
export function raisedOf(points: RoadPoint[]): { from: number; to: number }[] {
  // A flat road needs no curve here
  if (!hasHeights(points)) return []
  const { at, heights } = profileOf(points)
  return at.slice(1).flatMap((to, i) => (heights[i] !== 0 || heights[i + 1] !== 0 ? [{ from: at[i], to }] : []))
}
