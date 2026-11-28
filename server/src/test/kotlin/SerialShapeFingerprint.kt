package ch.nokillswit

import ch.nokillswit.infra.json.sha256Hex
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.descriptors.PolymorphicKind
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.StructureKind

/**
 * The sha256 of every reachable descriptor's kind, nullability and elements (name, optionality, type), in a stable order. Classes,
 * enums and objects are keyed by their serial name; a list or map is NOT (every list shares one name): it is written as
 * `List<X>` / `Map<K,V>` after its element types, and its elements are walked wherever it occurs.
 */
// `isElementOptional` and `PolymorphicKind` are the read-only half of an experimental API.
@OptIn(ExperimentalSerializationApi::class)
fun serialShapeFingerprint(vararg roots: SerialDescriptor): String {
    val lines = sortedMapOf<String, String>()
    fun label(d: SerialDescriptor): String = when (d.kind) {
        StructureKind.LIST -> "List<${label(d.getElementDescriptor(0))}>" + if (d.isNullable) "?" else ""
        StructureKind.MAP ->
            "Map<${label(d.getElementDescriptor(0))},${label(d.getElementDescriptor(1))}>" + if (d.isNullable) "?" else ""
        else -> d.serialName
    }

    fun walk(d: SerialDescriptor) {
        when {
            d.kind == StructureKind.LIST || d.kind == StructureKind.MAP -> {
                for (i in 0 until d.elementsCount) walk(d.getElementDescriptor(i))
            }
            d.kind is PolymorphicKind -> error("polymorphic ${d.serialName}: describe its subclasses before storing it")
            d.serialName !in lines -> {
                val elements = (0 until d.elementsCount).joinToString(",") { i ->
                    "${d.getElementName(i)}${if (d.isElementOptional(i)) "?" else ""}:${label(d.getElementDescriptor(i))}"
                }
                lines[d.serialName] = "${d.kind}|${d.isNullable}|$elements"
                for (i in 0 until d.elementsCount) walk(d.getElementDescriptor(i))
            }
        }
    }
    roots.forEach(::walk)
    roots.forEach { lines["root:${label(it)}"] = "" }
    return sha256Hex(lines.entries.joinToString("\n") { "${it.key}=${it.value}" })
}
