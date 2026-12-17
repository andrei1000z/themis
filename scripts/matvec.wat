;; The hot loop of the Atlas engine: out = W * x with 4-wide float vectors.
;; Compiled bytes are embedded in atlas.js; rebuild with:  node scripts/build-wasm.js
(module
  (memory (import "env" "mem") 1)
  ;; All pointers are byte offsets into the shared memory. cols must be a multiple of 16.
  (func (export "matvec") (param $w i32) (param $x i32) (param $out i32) (param $rows i32) (param $cols i32)
    (local $i i32) (local $n i32)
    (local $a v128) (local $b v128) (local $c v128) (local $d v128)
    (local.set $n (i32.shl (local.get $cols) (i32.const 2)))
    (block $done
      (loop $row
        (br_if $done (i32.eqz (local.get $rows)))
        (local.set $a (v128.const f32x4 0 0 0 0))
        (local.set $b (v128.const f32x4 0 0 0 0))
        (local.set $c (v128.const f32x4 0 0 0 0))
        (local.set $d (v128.const f32x4 0 0 0 0))
        (local.set $i (i32.const 0))
        (loop $col
          (local.set $a (f32x4.add (local.get $a) (f32x4.mul
            (v128.load (i32.add (local.get $w) (local.get $i)))
            (v128.load (i32.add (local.get $x) (local.get $i))))))
          (local.set $b (f32x4.add (local.get $b) (f32x4.mul
            (v128.load offset=16 (i32.add (local.get $w) (local.get $i)))
            (v128.load offset=16 (i32.add (local.get $x) (local.get $i))))))
          (local.set $c (f32x4.add (local.get $c) (f32x4.mul
            (v128.load offset=32 (i32.add (local.get $w) (local.get $i)))
            (v128.load offset=32 (i32.add (local.get $x) (local.get $i))))))
          (local.set $d (f32x4.add (local.get $d) (f32x4.mul
            (v128.load offset=48 (i32.add (local.get $w) (local.get $i)))
            (v128.load offset=48 (i32.add (local.get $x) (local.get $i))))))
          (local.set $i (i32.add (local.get $i) (i32.const 64)))
          (br_if $col (i32.lt_u (local.get $i) (local.get $n))))
        (local.set $a (f32x4.add (f32x4.add (local.get $a) (local.get $b)) (f32x4.add (local.get $c) (local.get $d))))
        (f32.store (local.get $out) (f32.add
          (f32.add (f32x4.extract_lane 0 (local.get $a)) (f32x4.extract_lane 1 (local.get $a)))
          (f32.add (f32x4.extract_lane 2 (local.get $a)) (f32x4.extract_lane 3 (local.get $a)))))
        (local.set $w (i32.add (local.get $w) (local.get $n)))
        (local.set $out (i32.add (local.get $out) (i32.const 4)))
        (local.set $rows (i32.sub (local.get $rows) (i32.const 1)))
        (br $row)))))
